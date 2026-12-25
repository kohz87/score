package app.score.companion.model

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.snapshots.Snapshot
import app.score.companion.core.keep.TooLarge
import app.score.companion.core.net.Told
import app.score.companion.core.net.waitSeconds
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.nextOf
import java.io.IOException
import java.io.InputStream
import java.security.GeneralSecurityException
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
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** What Score takes in one message. */
const val MOST_FILES = 10
const val LARGEST_FILE = 25L * 1024 * 1024
const val LONGEST_MESSAGE = 16_384
/** What was pressed just before the person left still arrives, but nothing goes on for long that nobody sees. */
private val AFTER_LEAVING = 10.seconds

/** What the person is writing in one chat. In memory only, and it stays when the app locks. */
class Draft {
    val text = TextFieldState()
    val files = mutableStateListOf<Enclosed>()
}

/** A file or picture that was picked. */
class Picked(val name: String, val open: () -> Content)

/** Its bytes. A picture's are already without what it knew of its place. */
class Content(val name: String, val isPicture: Boolean, val from: InputStream)

/** A picture that can't be read can't be cleaned either, so it isn't sent. */
class NoPicture : IOException("No picture")

/** The boxes to write in, and the messages on their way. */
class Writing(
    private val phone: Phone, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope, private val io: CoroutineDispatcher,
    private val say: (String) -> Unit, private val arrived: (Letter) -> Unit,
) {
    private val drafts = mutableMapOf<ChatKey, Draft>()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var job: Job? = null
    private var isOn = false

    fun draft(key: ChatKey): Draft = drafts.getOrPut(key, ::Draft)

    suspend fun open() {
        phone.outbox.open()
        scope.launch { combine(phone.outbox.letters, phone.outbox.onItsWay, ::Pair).collect { (all, now) -> state.update { it.copy(letters = all, onItsWay = now) } } }
    }

    /** Whether it was stored; from then on it goes by itself. */
    suspend fun send(key: ChatKey, isHome: Boolean): Boolean {
        val draft = draft(key)
        val files = draft.files.toList()
        // Score takes no message without a word.
        val text = draft.text.text.toString().trim().ifEmpty { files.joinToString(", ") { it.name } }
        if (text.isEmpty()) return false
        if (text.encodeToByteArray().size > LONGEST_MESSAGE) return false.also { say("This is too long for one message. Shorten it, or send it as a file.") }
        // First out of the box, so that a second press sends nothing.
        val was = draft.text.text.toString()
        draft.text.clearText()
        draft.files.clear()
        val letter = Letter(UUID.randomUUID().toString(), key.chatId, text, phone.now().toEpochMilli(), key.topicId, isHome, files)
        val isStored = stored { phone.outbox.add(letter) }
        if (!isStored) {
            draft.text.setTextAndPlaceCursorAtEnd(was)
            draft.files.addAll(files)
            say("This phone couldn’t store that, so it wasn’t sent. Is its storage full?")
        }
        wake.trySend(Unit)
        return isStored
    }

    private suspend fun stored(what: suspend () -> Unit): Boolean = try {
        what()
        true
    } catch (_: IOException) {
        false
    } catch (_: GeneralSecurityException) {
        false
    }

    /** Back into the box, if nothing else stands there meanwhile. */
    fun takeBack(letter: Letter) {
        scope.launch {
            var taken: Letter? = null
            if (!stored { taken = phone.outbox.takeBack(letter.key) }) return@launch say("This phone couldn’t store that.")
            val back = taken ?: return@launch say("It is on its way already.")
            wake.trySend(Unit)
            val draft = draft(ChatKey(back.chatId, back.topicId))
            val names = back.files.joinToString(", ") { it.name }
            if (back.text != names) draft.text.run { setTextAndPlaceCursorAtEnd(if (text.isBlank()) back.text else "${back.text}\n$text") }
            // Score may have forgotten what it was given long ago; new, they are sent again.
            draft.files.addAll(back.files.map { it.copy(upload = null) })
        }
    }

    fun again(letter: Letter) {
        scope.launch {
            stored { phone.outbox.again(letter.key) }
            wake.trySend(Unit)
        }
    }

    // Files

    fun add(key: ChatKey, all: List<Picked>) {
        scope.launch {
            val draft = draft(key)
            val room = MOST_FILES - draft.files.size
            if (all.size > room) say("One message takes $MOST_FILES files. The others weren’t added.")
            for (one in all.take(room)) add(draft, one)?.let(say)
        }
    }

    /** Null, or why not. */
    private suspend fun add(draft: Draft, one: Picked): String? = withContext(io) {
        val id = UUID.randomUUID().toString()
        try {
            val content = one.open()
            val stored = content.from.use { phone.vault.put(id, it, LARGEST_FILE) }
            if (stored.size == 0L) {
                phone.vault.delete(id)
                return@withContext "“${one.name}” is empty, so it wasn’t added."
            }
            val file = Enclosed(id, content.name, null, stored.size, content.isPicture, stored.key)
            Snapshot.withMutableSnapshot { draft.files.add(file) }
            null
        } catch (_: TooLarge) {
            "“${one.name}” is larger than 25 MB. Score takes no larger file."
        } catch (_: NoPicture) {
            "“${one.name}” couldn’t be read as a picture, so it wasn’t added."
        } catch (_: IOException) {
            "“${one.name}” couldn’t be read, so it wasn’t added."
        } catch (_: SecurityException) {
            "“${one.name}” couldn’t be read, so it wasn’t added."
        }
    }

    fun remove(key: ChatKey, file: Enclosed) {
        draft(key).files.remove(file)
        scope.launch(io) { phone.vault.delete(file.id) }
    }

    // Sending

    fun begin(reading: Reading) {
        isOn = true
        wake.trySend(Unit)
        if (job?.isActive != true) job = scope.launch { go(reading) }
    }

    fun leave() {
        isOn = false
        wake.trySend(Unit)
        val now = job ?: return
        scope.launch {
            delay(AFTER_LEAVING)
            if (!isOn) now.cancel()
        }
    }

    fun reached() {
        wake.trySend(Unit)
    }

    private suspend fun go(reading: Reading) {
        var failures = 0
        while (isOn) {
            if (nextOf(phone.outbox.letters.value) == null) {
                wake.receive()
                continue
            }
            val trouble = phone.outbox.send(reading.api, { isOn }) { letter, id ->
                state.update { it.copy(sent = it.sent + (id to letter)) }
                arrived(letter)
            }
            failures = if (trouble == null) 0 else failures + 1
            if (trouble is Told.Refused && trouble.code == "cant_store") say(trouble.message)
            // What else is wrong stands over the place already. A press, or Score's being there again, ends the waiting.
            if (trouble != null && isOn) withTimeoutOrNull(waitSeconds(failures).seconds) { wake.receive() }
        }
    }

    /** Unlinked or removed: all of it goes, also what stands in the boxes. */
    suspend fun forget() {
        isOn = false
        job?.cancel()
        job?.join()
        job = null
        drafts.clear()
        phone.outbox.forget()
    }
}
