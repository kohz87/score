package app.score.companion.core.talk

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.TextPart
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.Told
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okio.BufferedSink

/** How much of the files of a message has gone. */
data class OnItsWay(val gone: Long = 0, val all: Long = 0)

/** What came of taking a message back. `UNKNOWN`: only Score could say whether it has it, and it wasn't reached. */
enum class Back { DONE, TOO_LATE, UNKNOWN }

/**
 * Takes to Score what waits in the outbox, on two ways that don't wait for each other: files (`bring`), and messages whose files are
 * there (`send`). Of each chat only the first goes, so their order stays; a message that has trouble of its own holds up its own chat
 * and no other. Score knows the key of each, so sending it again makes no second one.
 */
class Sending internal constructor(private val outbox: Outbox, private val vault: Vault, private val now: () -> Long, private val io: CoroutineDispatcher) {
    private val _onItsWay = MutableStateFlow<Map<String, OnItsWay>>(emptyMap())
    private val _held = MutableStateFlow<Map<String, Told.Trouble>>(emptyMap())
    /** By the key of the message. */
    val onItsWay: StateFlow<Map<String, OnItsWay>> = _onItsWay.asStateFlow()

    /** What went wrong the last time with this message, and only with it. It is tried again by itself. */
    val held: StateFlow<Map<String, Told.Trouble>> = _held.asStateFlow()

    private val bringing = Mutex()
    private val sending = Mutex()
    /** How often a file took longer than there is time for. */
    private val slow = HashMap<String, Int>()
    /** Whose files were put up again already: Score forgets some that no message names. */
    private val renewed = HashSet<String>()

    private class End(val told: Told.Trouble, val isForAll: Boolean)

    private fun first(chats: Set<String>, isMine: (Letter) -> Boolean) = firstOfEach(outbox.letters.value).find { it.refused == null && it.chatId !in chats && isMine(it) }
    private val hasFiles = { letter: Letter -> letter.files.any { it.upload == null } }
    private val isReady = { letter: Letter -> !hasFiles(letter) }
    val hasToBring: Boolean get() = first(emptySet(), hasFiles) != null
    val hasToSend: Boolean get() = first(emptySet(), isReady) != null

    /** Until nothing is left to put up (null), or something is in the way. `goesOn` is asked before each message. */
    suspend fun bring(api: ScoreApi, goesOn: () -> Boolean = { true }): Told.Trouble? = way(bringing, goesOn, hasFiles) { bringOne(api, it) }

    /** The same for the messages. `arrived`: the letter and Score's id for its message. */
    suspend fun send(api: ScoreApi, goesOn: () -> Boolean = { true }, arrived: (Letter, String) -> Unit): Told.Trouble? =
        way(sending, goesOn, isReady) { sendOne(api, it, arrived) }

    private suspend fun way(lock: Mutex, goesOn: () -> Boolean, isMine: (Letter) -> Boolean, one: suspend (Letter) -> End?): Told.Trouble? = lock.withLock {
        val waiting = HashSet<String>()
        var trouble: Told.Trouble? = null
        try {
            while (goesOn()) {
                val letter = first(waiting, isMine) ?: break
                if (now() - letter.at > TOO_OLD_MS) {
                    outbox.change(letter.key) { it.copy(refused = "This waited for months. Take it back, and write it again if it still counts.") }
                    continue
                }
                val end = try {
                    one(letter)
                } finally {
                    _onItsWay.update { it - letter.key }
                }
                if (end != null) trouble = end.told
                if (end?.isForAll == true) break
                _held.update { if (end == null) it - letter.key else it + (letter.key to end.told) }
                if (end != null) waiting += letter.chatId
            }
            trouble
        } catch (_: IOException) {
            CANT_STORE
        } catch (_: GeneralSecurityException) {
            CANT_STORE
        }
    }

    private suspend fun bringOne(api: ScoreApi, letter: Letter): End? {
        val all = letter.files.sumOf(Enclosed::size)
        var gone = 0L
        for (file in letter.files) {
            _onItsWay.update { it + (letter.key to OnItsWay(gone, all)) }
            // Looked at whole before a byte of it goes: a damaged one would only break off, again and again.
            if (file.upload == null && !withContext(io) { vault.isWhole(file.id, file.key, file.size) }) return refuse(letter, lost(file))
            if (file.upload == null) {
                val before = gone
                val ask = api.uploading(file.name, file.type, Bytes(file) { now -> _onItsWay.update { it + (letter.key to OnItsWay(before + now, all)) } })
                val told = api.upload(ask)
                if (told !is Told.Good) return whatNow(letter, file, told as Told.Trouble, ask)
                slow -= file.id
                outbox.change(letter.key) { one -> one.copy(files = one.files.map { if (it.id == file.id) it.copy(upload = told.value.id) else it }) } ?: return null
            }
            gone += file.size
        }
        return null
    }

    private suspend fun whatNow(letter: Letter, file: Enclosed, told: Told.Trouble, ask: Ask): End? {
        if (told is Told.NotReached && ask.mayHaveArrived && told.failure.isTooSlow) {
            val times = slow.merge(file.id, 1, Int::plus)!!
            if (times >= MOST_SLOW) return refuse(letter, tooSlow(file)).also { slow -= file.id }
        }
        if (told is Told.Refused && told.code !in PASSING) return refuse(letter, told)
        return End(told, isForAll(told, ask))
    }

    /** Then every other message would fail the same way, and only take time. Where Score was there, it may be this one alone. */
    private fun isForAll(told: Told.Trouble, ask: Ask) = told == Told.Removed || told is Told.TooOld || (told is Told.NotReached && !ask.mayHaveArrived)

    private suspend fun sendOne(api: ScoreApi, first: Letter, arrived: (Letter, String) -> Unit): End? {
        _onItsWay.update { it + (first.key to OnItsWay()) }
        // Written down first: an app that ends in the middle must not offer to take back what Score has.
        val letter = outbox.change(first.key) { it.copy(mayHaveArrived = true) } ?: return null
        val ask = api.sending(letter.chatId, letter.key, letter.text, letter.files.map { checkNotNull(it.upload) }, letter.topicId, letter.home)
        return when (val told = api.send(ask)) {
            is Told.Good -> {
                // First the screen, then the phone: when it ends here, the same is sent again and Score says that it has it.
                arrived(letter, told.value.id)
                outbox.arrived(letter)
                null
            }
            is Told.Refused -> when {
                told.code in PASSING -> End(told, false)
                told.code == "bad_request" && letter.files.isNotEmpty() && renewed.add(letter.key) -> {
                    outbox.change(letter.key) { one -> one.copy(files = one.files.map { it.copy(upload = null) }, mayHaveArrived = false) }
                    null
                }
                else -> refuse(letter, told)
            }
            is Told.Trouble -> {
                if (!ask.mayHaveArrived && !first.mayHaveArrived) outbox.change(letter.key) { it.copy(mayHaveArrived = false) }
                End(told, isForAll(told, ask))
            }
        }
    }

    /** Score looks for the key before anything else, so a refusal says that no message was made. Only `key_used` says that one was. */
    private suspend fun refuse(letter: Letter, told: Told.Refused): End? {
        outbox.change(letter.key) { it.copy(refused = told.message, mayHaveArrived = told.code == "key_used") }
        return null
    }

    /** The person says so: from the beginning. */
    suspend fun again(key: String) {
        outbox.again(key)
        _held.update { it - key }
        renewed -= key
    }

    /**
     * Out of the way and back into its box. One that Score answered with an error may have been made all the same; then the chat is looked
     * at first. Score has answered for each of its tries, so what isn't in the chat now doesn't come later.
     */
    suspend fun takeBack(key: String, api: ScoreApi?, into: (Letter) -> Note): Back {
        if (outbox.takeBack(key, into = into) != null) return Back.DONE.also { forget(key) }
        if (_held.value[key] !is Told.Refused) return Back.TOO_LATE
        return sending.withLock {
            val letter = outbox.letters.value.find { it.key == key } ?: return Back.TOO_LATE
            if (_held.value[key] !is Told.Refused) return Back.TOO_LATE
            val page = (api?.messages(letter.chatId, letter.topicId, LOOKED_AT) as? Told.Good)?.value ?: return Back.UNKNOWN
            if (page.items.any { it.agentId == null && it.parts.any { part -> part is TextPart && part.text == letter.text } }) return Back.TOO_LATE
            if (page.before != null && page.items.last().written.toEpochMilli() > letter.at) return Back.UNKNOWN
            (if (outbox.takeBack(key, true, into) == null) Back.TOO_LATE else Back.DONE).also { forget(key) }
        }
    }

    private fun forget(key: String) = _held.update { it - key }

    private inner class Bytes(private val file: Enclosed, private val each: (Long) -> Unit) : Outgoing {
        override val size = file.size
        override fun writeTo(sink: BufferedSink) = vault.copy(file.id, file.key, sink, each)
    }

    private companion object {
        /** Nothing is wrong with the message: later it may go. */
        val PASSING = setOf("internal", "busy")
        const val LOOKED_AT = 50
        const val MOST_SLOW = 2

        /** Score remembers a key for 180 days. After that the same message would count as a new one. */
        val TOO_OLD_MS = TimeUnit.DAYS.toMillis(150)
        fun lost(file: Enclosed) = Told.Refused("lost", "This phone can’t read “${file.name}” any more, so this wasn’t sent. Take it back and add the file again.")
        fun tooSlow(file: Enclosed) = Told.Refused("slow", "“${file.name}” took too long over this connection, so this wasn’t sent. Try again on a faster one.")
        val CANT_STORE = Told.Refused("cant_store", "This phone couldn’t store what is on its way, so it wasn’t sent. Is it full?")
    }
}
