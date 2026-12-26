package app.score.companion.model

import androidx.compose.foundation.text.input.clearText
import app.score.companion.core.net.Told
import app.score.companion.core.net.waitSeconds
import app.score.companion.core.talk.Back
import app.score.companion.core.talk.Letter
import java.util.UUID
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

const val LONGEST_MESSAGE = 16_384
/** What was pressed just before the person left still arrives, but nothing goes on for long that nobody sees. */
private val AFTER_LEAVING = 10.seconds

/** The messages on their way: files go on one way and words on the other, so that a large file holds up nobody else. */
class Writing(
    private val phone: Phone, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope, io: CoroutineDispatcher,
    private val say: (String) -> Unit, private val made: () -> Unit, private val arrived: (Letter) -> Unit,
) {
    val boxes = Boxes(phone, state, scope, io, say)
    val tasks = NewTasks(phone, state, scope, say) { wake() }
    val sharing = Sharing(phone, state, scope, tasks, say) { wake() }
    private val outbox get() = phone.outbox
    private var isOn = false
    private var reading: Reading? = null

    /** From the first moment, for as long as the app is there. */
    fun watch() {
        sharing.watch()
        scope.launch {
            combine(outbox.letters, outbox.sending.onItsWay, outbox.sending.held, outbox.cantRead) { all, now, held, cant ->
                { it: Inside -> it.copy(letters = all, onItsWay = now, held = held, cantReadLetters = cant) }
            }.collect { state.update(it) }
        }
        scope.launch { combine(outbox.tasks, outbox.making.held) { all, held -> { it: Inside -> it.copy(kept = all, keptHeld = held) } }.collect { state.update(it) } }
    }

    suspend fun open(): Boolean = outbox.open().also {
        if (it) {
            boxes.fill()
            tasks.fill()
        }
    }

    /** Whether it was stored; from then on it goes by itself. */
    suspend fun send(key: ChatKey, isHome: Boolean): Boolean {
        val draft = boxes.draft(key)
        val files = draft.files.toList()
        // Score takes no message without a word.
        val text = draft.text.text.toString().trim().ifEmpty { files.joinToString(", ") { it.name } }
        if (text.isEmpty()) return false
        if (text.encodeToByteArray().size > LONGEST_MESSAGE) return false.also { say("This is too long for one message. Shorten it, or send it as a file.") }
        val letter = Letter(UUID.randomUUID().toString(), key.chatId, text, phone.now().toEpochMilli(), key.topicId, isHome, files)
        // First out of the box, so that a second press sends nothing.
        draft.text.clearText()
        draft.files.clear()
        val trouble = troubleOf { outbox.add(letter) }
        if (trouble != null) {
            boxes.putBack(letter)
            say("$trouble It wasn’t sent.")
            // The person may have left meanwhile, when the box stood empty.
            boxes.keep()
        }
        wake()
        return trouble == null
    }

    fun takeBack(letter: Letter) {
        scope.launch {
            var end = Back.TOO_LATE
            troubleOf { end = outbox.sending.takeBack(letter.key, reading?.api, boxes::with) }?.let { return@launch say(it) }
            when (end) {
                Back.TOO_LATE -> say("It is on its way, or Score has it already.")
                Back.UNKNOWN -> say("Score may have it already, and couldn’t be asked. Try again when it is reached.")
                // One that came from another app stands on its own sheet again.
                Back.DONE -> if (letter.shared == null) boxes.putBack(letter).also { boxes.keep() }
            }
            wake()
        }
    }

    fun again(letter: Letter) {
        scope.launch {
            troubleOf { outbox.sending.again(letter.key) }?.let(say)
            wake()
        }
    }

    /** One way to Score. It rests when there is nothing for it, and after a trouble for longer each time. */
    private inner class Way(private val has: () -> Boolean, private val run: suspend (Reading) -> Told.Trouble?) {
        private val press = Channel<Unit>(Channel.CONFLATED)
        private var rests = false
        var job: Job? = null

        fun wake() { press.trySend(Unit) }

        /** Something may be ready for it; but that doesn't end its rest after a trouble. */
        fun look() { if (!rests) wake() }

        fun begin(reading: Reading) {
            wake()
            if (job?.isActive != true) job = scope.launch { go(reading) }
        }

        private suspend fun go(reading: Reading) {
            var failures = 0
            while (isOn) {
                val isOpen = open()
                if (isOpen && !has()) {
                    press.receive()
                    continue
                }
                val trouble = if (isOpen) run(reading) else null
                failures = if (isOpen && trouble == null) 0 else failures + 1
                if (trouble is Told.Refused && trouble.code == "cant_store") say(trouble.message)
                // What else is wrong stands over the place already, or at the message. A press, or Score's being there again, ends the rest.
                rests = true
                if (failures > 0 && isOn) withTimeoutOrNull(waitSeconds(failures).seconds) { press.receive() }
                rests = false
            }
        }
    }

    private val files: Way = Way({ outbox.sending.hasToBring }) { reading -> outbox.sending.bring(reading.api) { words.look(); isOn } }
    private val words: Way = Way({ outbox.sending.hasToSend }) { reading ->
        outbox.sending.send(reading.api, { files.look(); isOn }) { letter, id ->
            state.update { it.copy(sent = it.sent + (id to letter)) }
            arrived(letter)
        }.also { files.look() }
    }
    /** What may not start any more is asked about first, also while Score isn't there. */
    private val newTasks: Way = Way({ outbox.making.hasToSend }) { reading ->
        outbox.making.send(reading.api, { isOn }) { task, sent ->
            state.update { it.copy(made = it.made + (sent.id to task)) }
            if (sent.notStarted) say("“${task.title.take(60)}” was made, but it couldn’t start. Look at it under Tasks.")
            made()
        }
    }
    private val ways = listOf(files, words, newTasks)

    private fun wake() = ways.forEach(Way::wake)

    fun begin(reading: Reading) {
        isOn = true
        this.reading = reading
        for (one in ways) one.begin(reading)
    }

    fun leave() {
        isOn = false
        wake()
        scope.launch {
            boxes.keep()
            tasks.keep()
            sharing.keep()
        }
        val now = ways.mapNotNull(Way::job)
        scope.launch {
            delay(AFTER_LEAVING)
            if (!isOn) now.forEach(Job::cancel)
        }
    }

    fun reached() = wake()

    /** Unlinked or removed: all of it goes, also what stands in the boxes. */
    suspend fun forget() {
        isOn = false
        reading = null
        for (one in ways) one.job?.run { cancel(); join() }
        boxes.forget()
        tasks.forget()
        sharing.forget()
        // What can't be deleted can't be read any more either: its key goes too.
        troubleOf { outbox.forget() }
    }
}
