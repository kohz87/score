package app.score.companion.core.net

import java.net.HttpURLConnection
import app.score.companion.core.api.lineOf
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

enum class Place { HOME, OUTSIDE }

/** Where to try, in this order, and how long each. */
data class Try(val address: Address, val place: Place, val connectMs: Long, val readMs: Long)

private const val HOME_CONNECT_MS = 1_500L
/** All addresses at home together, so that away from home nobody waits long for the one outside. */
private const val HOME_ALL_MS = 3_000L
private const val HOME_READ_MS = 8_000L
private const val OUTSIDE_CONNECT_MS = 8_000L
private const val OUTSIDE_READ_MS = 15_000L

/** Home first, the one that answered last before the others; then the one outside. Both must have the same key. */
fun triesFor(home: List<Address>, outside: Address?, lastHome: Address?): List<Try> {
    val each = if (home.isEmpty()) 0 else minOf(HOME_CONNECT_MS, HOME_ALL_MS / home.size)
    return home.sortedBy { it != lastHome }.map { Try(it, Place.HOME, each, HOME_READ_MS) } +
        listOfNotNull(outside?.let { Try(it, Place.OUTSIDE, OUTSIDE_CONNECT_MS, OUTSIDE_READ_MS) })
}

/** The one that says most: those before `NOT_SECURED` are what every address in another network gives. */
fun furthest(failures: List<Failure>): Failure = failures.maxByOrNull { it.why } ?: Failure(Why.NO_ANSWER)

/** Seconds until the next try by itself: 1, 2, 4 … 60. */
fun waitSeconds(failures: Int): Int = if (failures < 1) 0 else minOf(60, 1 shl minOf(failures - 1, 6))

sealed interface Told<out T> {
    data class Good<T>(val value: T) : Told<T>

    sealed interface Trouble : Told<Nothing>

    /** At no address. `failure` is that of the address where it got furthest. */
    data class NotReached(val failure: Failure) : Trouble

    /** Score hangs up at once, twice: not linked any more, or its door is shut. The phone deletes nothing because of it. */
    data object ShutOut : Trouble

    /** Score said so itself: the person removed this phone. */
    data object Removed : Trouble

    data class TooOld(val message: String) : Trouble

    /** `message` is a sentence of Score for the person. */
    data class Refused(val code: String, val message: String) : Trouble

    /** Not what the contract says. Nothing of it is used. */
    data object NotUnderstood : Trouble
}

/** Score's door, at whichever address it answers. One request at a time, over one connection. */
class Door(
    private val home: List<Address>,
    private val outside: Address?,
    private val lineTo: (Try) -> Road,
    private val againMs: Long = 1_000,
) {
    private class Current(val at: Try, val line: Road)

    private val oneAtATime = Mutex()
    private var current: Current? = null
    private var lastHome: Address? = null

    @Volatile
    private var trying: Try? = null

    /** Where the last answer came from. */
    @Volatile
    var place: Place? = null
        private set

    /** The person may have come home, or left: begin with the first address again. */
    suspend fun lookAround() = oneAtATime.withLock { drop() }

    suspend fun <T> ask(ask: Ask, read: (String) -> T): Told<T> =
        answerTo({ it.ask(ask) }, ask::isOver) { told(it, read) }

    /** The bytes of a file. */
    suspend fun fetch(ask: Ask): Told<ByteArray> = answerTo({ it.ask(ask) }, { false }) { answer ->
        answer.file?.let { Told.Good(it) } ?: told(answer) { throw IllegalArgumentException("no file") }
    }

    /** With what Score says of them. */
    suspend fun fetchNamed(ask: Ask): Told<Pair<ByteArray, Map<String, String>>> = answerTo({ it.ask(ask) }, { false }) { answer ->
        answer.file?.let { Told.Good(it to answer.says) } ?: told(answer) { throw IllegalArgumentException("no file") }
    }

    /** The same with its number, unless it is still the one that the phone has: then null. One that is slow isn't asked for again at once. */
    suspend fun fetchTagged(ask: Ask): Told<Pair<ByteArray, String>?> = answerTo({ it.ask(ask) }, ask::isOver) { answer ->
        val (file, tag) = answer.file to answer.tag
        when {
            answer.status == HttpURLConnection.HTTP_NO_CONTENT -> Told.Good(null)
            file != null && tag != null -> Told.Good(file to tag)
            else -> told(answer) { throw IllegalArgumentException("no file") }
        }
    }

    /** Good when the stream had begun and then ended. Until then this door does nothing else, and it begins at home each time. */
    suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Told<Unit> {
        lookAround()
        var isOpen = false
        val open = {
            isOpen = true
            // The answer itself ends only with the stream.
            trying?.let(::answered)
            opened()
        }
        return answerTo({ it.follow(ask, open, hear) }, { false }) { if (isOpen) Told.Good(Unit) else told(it) { throw IllegalArgumentException("no stream") } }
    }

    private suspend fun <T> answerTo(go: suspend (Road) -> Attempt, isEnd: (Attempt) -> Boolean, read: (Attempt.Answer) -> Told<T>): Told<T> = oneAtATime.withLock {
        val known = current?.line?.let { go(it) }
        if (known != null && known !is Attempt.Answer) drop()
        val answer = if (known is Attempt.Answer || (known != null && isEnd(known))) known else round(go, isEnd)
        when (answer) {
            is Attempt.Answer -> read(answer)
            is Attempt.Silence -> Told.NotReached(answer.failure)
            Attempt.ShutOut -> Told.ShutOut
        }
    }

    suspend fun close() = lookAround()

    private fun answered(by: Try) {
        place = by.place
        if (by.place == Place.HOME) lastHome = by.address
    }

    private fun drop() {
        current?.line?.close()
        current = null
    }

    /** `ShutOut` only when it happened twice: once can be a Score that is just starting. */
    private suspend fun round(go: suspend (Road) -> Attempt, isEnd: (Attempt) -> Boolean): Attempt {
        var shut = 0
        while (true) {
            val answer = everywhere(go, isEnd)
            if (answer != Attempt.ShutOut) return answer
            if (++shut == 2) return answer
            delay(againMs)
        }
    }

    private suspend fun everywhere(go: suspend (Road) -> Attempt, isEnd: (Attempt) -> Boolean): Attempt {
        var isShut = false
        val failures = mutableListOf<Failure>()
        for (one in triesFor(home, outside, lastHome)) {
            val line = lineTo(one)
            trying = one
            val attempt = go(line)
            if (attempt is Attempt.Answer) {
                current = Current(one, line)
                answered(one)
                return attempt
            }
            line.close()
            if (isEnd(attempt)) return attempt
            if (attempt is Attempt.Silence) failures += attempt.failure else isShut = true
        }
        return if (isShut) Attempt.ShutOut else Attempt.Silence(furthest(failures))
    }
}

@Serializable
private class ErrorAnswer(@SerialName("error") val error: Words) {
    @Serializable
    class Words(val code: String, val message: String)
}

private val json = Json { ignoreUnknownKeys = true }
private const val LONGEST_MESSAGE = 300

/** By the table in docs/APP-API.md. `read` throws IllegalArgumentException for what isn't as the contract says. */
fun <T> told(answer: Attempt.Answer, read: (String) -> T): Told<T> {
    val problem = if (answer.status in 200..299) null else errorOf(answer)
    return when {
        answer.status == 204 || (answer.status in 200..299 && answer.isJson) -> try {
            Told.Good(read(answer.body))
        } catch (_: IllegalArgumentException) {
            Told.NotUnderstood
        }
        answer.status == 401 && problem?.code == "not_linked" -> Told.Removed
        problem == null -> Told.NotUnderstood
        answer.status == 426 -> Told.TooOld(problem.message)
        else -> problem
    }
}

private fun errorOf(answer: Attempt.Answer): Told.Refused? {
    if (!answer.isJson) return null
    val words = try {
        json.decodeFromString<ErrorAnswer>(answer.body).error
    } catch (_: IllegalArgumentException) {
        return null
    }
    val message = lineOf(words.message, LONGEST_MESSAGE).ifEmpty { "Score couldn’t do that." }
    return Told.Refused(words.code.take(40), message)
}
