package app.score.companion.core.talk

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.Told
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okio.BufferedSink

/** What is on its way right now, and how much of its files has gone. */
data class OnItsWay(val key: String, val gone: Long = 0, val all: Long = 0)

/**
 * The messages that wait. Each is stored before anything is sent, and is deleted only when Score has answered, so it survives the end of
 * the app; Score knows its key, so sending it again makes no second one. In the order they were written, one at a time.
 */
class Outbox(private val file: SealedFile, private val vault: Vault, private val now: () -> Long, private val io: CoroutineDispatcher) {
    private val _letters = MutableStateFlow<List<Letter>>(emptyList())
    private val _onItsWay = MutableStateFlow<OnItsWay?>(null)
    val letters: StateFlow<List<Letter>> = _letters.asStateFlow()
    val onItsWay: StateFlow<OnItsWay?> = _onItsWay.asStateFlow()

    /** Around each change, with its writing to the phone. Nothing is sent under it. */
    private val changing = Mutex()
    private val sending = Mutex()

    suspend fun open() = changing.withLock {
        withContext(io) {
            _letters.value = Letters.read(file.read())
            vault.keepOnly(_letters.value.flatMapTo(HashSet()) { one -> one.files.map(Enclosed::id) })
        }
    }

    /** Throws when the phone can't store it: then it isn't waiting, and its words are still in the box. */
    suspend fun add(letter: Letter) = change { it + letter }

    /** Null: too late, it may be with Score already. One that Score refused can always go. Its files stay in the vault, for the one who takes it. */
    suspend fun takeBack(key: String): Letter? {
        var taken: Letter? = null
        change { all ->
            taken = all.find { it.key == key && (!it.mayHaveArrived || it.refused != null) }
            if (taken == null) all else all.filterNot { it.key == key }
        }
        return taken
    }

    suspend fun again(key: String) = change { all -> all.map { if (it.key == key) it.copy(refused = null) else it } }

    /** All of it goes: the phone isn't linked any more. */
    suspend fun forget() = changing.withLock {
        withContext(NonCancellable + io) {
            _letters.value = emptyList()
            file.delete()
            vault.deleteAll()
        }
    }

    private suspend fun change(what: (List<Letter>) -> List<Letter>) = changing.withLock {
        // Once begun it is finished, or the phone and the screen would say different things.
        withContext(NonCancellable) {
            val new = what(_letters.value)
            if (new != _letters.value) {
                withContext(io) { file.write(Letters.toBytes(new)) }
                _letters.value = new
            }
        }
    }

    private suspend fun change(key: String, what: (Letter) -> Letter): Letter? {
        change { all -> all.map { if (it.key == key) what(it) else it } }
        return _letters.value.find { it.key == key }
    }

    /**
     * Sends what can go, until nothing is left (null) or something is in the way. `arrived`: the letter and Score's id for its message.
     * What Score refuses stays, with its sentence, and holds up only its own chat. `goesOn` is asked before each message.
     */
    suspend fun send(api: ScoreApi, goesOn: () -> Boolean = { true }, arrived: (Letter, String) -> Unit): Told.Trouble? = sending.withLock {
        /** Whose files were put up again already: Score forgets some that no message names. */
        val renewed = HashSet<String>()
        try {
            while (goesOn()) {
                val letter = nextOf(_letters.value) ?: return null
                if (now() - letter.at > TOO_OLD_MS) {
                    change(letter.key) { it.copy(refused = "This waited for months. Take it back, and write it again if it still counts.") }
                    continue
                }
                sendOne(api, letter, renewed, arrived)?.let { return it }
            }
            null
        } catch (_: IOException) {
            CANT_STORE
        } catch (_: GeneralSecurityException) {
            CANT_STORE
        } finally {
            _onItsWay.value = null
        }
    }

    private suspend fun sendOne(api: ScoreApi, first: Letter, renewed: MutableSet<String>, arrived: (Letter, String) -> Unit): Told.Trouble? {
        var letter = first
        val all = letter.files.sumOf(Enclosed::size)
        var gone = 0L
        _onItsWay.value = OnItsWay(letter.key, 0, all)
        for (file in letter.files) {
            if (file.upload == null) {
                if (!withContext(io) { vault.has(file.id, file.size) }) return refusedOr(letter, LOST)
                val before = gone
                val told = api.upload(file.name, file.type, Bytes(file) { _onItsWay.value = OnItsWay(letter.key, before + it, all) })
                if (told !is Told.Good) return refusedOr(letter, told as Told.Trouble)
                val id = told.value.id
                letter = change(letter.key) { one -> one.copy(files = one.files.map { if (it.id == file.id) it.copy(upload = id) else it }) } ?: return null
            }
            gone += file.size
        }
        _onItsWay.value = OnItsWay(letter.key, all, all)
        val couldHave = letter.mayHaveArrived
        // Written down first: an app that ends in the middle must not offer to take back what Score has.
        letter = change(letter.key) { it.copy(mayHaveArrived = true) } ?: return null
        val ask = api.sending(letter.chatId, letter.key, letter.text, letter.files.map { checkNotNull(it.upload) }, letter.topicId, letter.home)
        when (val told = api.send(ask)) {
            is Told.Good -> {
                // First the screen, then the phone: when it ends here, the same is sent again and Score says that it has it.
                arrived(letter, told.value.id)
                change { all -> all.filterNot { it.key == letter.key } }
                withContext(io) { letter.files.forEach { vault.delete(it.id) } }
                return null
            }
            is Told.Refused -> {
                val isFinal = told.code !in PASSING
                if (isFinal && letter.files.isNotEmpty() && told.code == "bad_request" && renewed.add(letter.key)) {
                    change(letter.key) { one -> one.copy(files = one.files.map { it.copy(upload = null) }, mayHaveArrived = false) }
                    return null
                }
                return refusedOr(letter, told)
            }
            is Told.Trouble -> {
                if (!ask.mayHaveArrived && !couldHave) change(letter.key) { it.copy(mayHaveArrived = false) }
                return told
            }
        }
    }

    /** Score looks for the key before anything else, so a refusal says that no message was made. Only `key_used` says that one was. */
    private suspend fun refusedOr(letter: Letter, told: Told.Trouble): Told.Trouble? {
        if (told !is Told.Refused || told.code in PASSING) return told
        change(letter.key) { it.copy(refused = told.message, mayHaveArrived = told.code == "key_used") }
        return null
    }

    private inner class Bytes(private val file: Enclosed, private val each: (Long) -> Unit) : Outgoing {
        override val size = file.size
        override fun writeTo(sink: BufferedSink) = vault.copy(file.id, file.key, sink, each)
    }

    private companion object {
        /** Nothing is wrong with the message: later it may go. */
        val PASSING = setOf("internal", "busy")

        /** Score remembers a key for 180 days. After that the same message would count as a new one. */
        val TOO_OLD_MS = TimeUnit.DAYS.toMillis(150)
        val LOST = Told.Refused("lost", "This phone can’t read a file of this message any more. Take it back and add the file again.")
        val CANT_STORE = Told.Refused("cant_store", "This phone couldn’t store what is on its way, so nothing was sent. Is it full?")
    }
}
