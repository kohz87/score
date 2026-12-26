package app.score.companion.core.task

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.Sent
import app.score.companion.core.net.Told
import app.score.companion.core.talk.CANT_STORE
import app.score.companion.core.talk.Outbox
import app.score.companion.core.talk.PASSING
import app.score.companion.core.talk.TOO_OLD_MS
import java.io.IOException
import java.security.GeneralSecurityException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

const val LATE = "This waited too long on your phone, so it wasn’t started. Start it now?"
private const val TIME_PASSED = "Its time passed before Score had it, so it wasn’t started. Start it now, or choose another time?"

/**
 * Takes the new tasks of the outbox to Score, each for itself. One whose time is over isn't sent: the person is asked. One that may have
 * arrived already is sent all the same, for only Score knows: it looks for the key first, and makes nothing that is late.
 */
class Making internal constructor(private val outbox: Outbox, private val now: () -> Long) {
    private val _held = MutableStateFlow<Map<String, Told.Trouble>>(emptyMap())
    /** What went wrong the last time with this one alone. It is tried again by itself. */
    val held: StateFlow<Map<String, Told.Trouble>> = _held.asStateFlow()
    private val sending = Mutex()

    private fun next(without: Set<String>) = outbox.tasks.value.find { it.refused == null && it.key !in without }
    val hasToSend: Boolean get() = next(emptySet()) != null

    /** Until nothing is left (null), or something is in the way of all. */
    suspend fun send(api: ScoreApi, goesOn: () -> Boolean = { true }, made: (NewTask, Sent) -> Unit): Told.Trouble? = sending.withLock {
        val tried = HashSet<String>()
        var trouble: Told.Trouble? = null
        try {
            askAgain()
            while (goesOn()) {
                val task = next(tried) ?: break
                tried += task.key
                val end = one(api, task, made)
                if (end == null) {
                    _held.update { it - task.key }
                    continue
                }
                if (end is Told.Refused) _held.update { it + (task.key to end) }
                trouble = end
                if (end !is Told.Refused) break
            }
            trouble
        } catch (_: IOException) {
            CANT_STORE
        } catch (_: GeneralSecurityException) {
            CANT_STORE
        }
    }

    /** All of them at once, before Score is asked: without a network the person hears it too. */
    suspend fun askAgain() {
        for (task in outbox.tasks.value) if (task.refused == null && !task.mayHaveArrived && isOver(task)) outbox.changeTask(task.key, ::late)
    }

    private fun isOver(task: NewTask) = task.deadline.let { it != null && it <= now() }
    private fun late(task: NewTask) = task.copy(refused = if (task.begins.at == null) LATE else TIME_PASSED, isLate = true, mayHaveArrived = false)

    private suspend fun one(api: ScoreApi, first: NewTask, made: (NewTask, Sent) -> Unit): Told.Trouble? {
        // Score remembers a key for a while only; after that the same would be another task.
        if (now() - first.at > TOO_OLD_MS) {
            outbox.changeTask(first.key) { it.copy(refused = "This waited for months. Take it back, and write it again if it still counts.") }
            return null
        }
        // Written down first, and looked at once more: the person may have taken it back meanwhile.
        val task = outbox.changeTask(first.key) { if (it.mayHaveArrived || !isOver(it)) it.copy(mayHaveArrived = true) else late(it) } ?: return null
        if (task.refused != null) return null
        val ask = api.making(task)
        return when (val told = api.send(ask)) {
            is Told.Good -> {
                made(task, told.value)
                outbox.taskArrived(task)
                null
            }
            is Told.Refused -> when (told.code) {
                in PASSING -> told
                // Score looked for the key and found nothing, so it doesn't have it.
                // Its clock counts from the person's next yes on. Without that yes nothing starts, whichever of the two is wrong.
                "too_late" -> null.also { outbox.changeTask(task.key) { late(it).copy(scoreIsAhead = maxOf(0, (ask.answeredAt ?: now()) - now())) } }
                else -> null.also { outbox.changeTask(task.key) { it.copy(refused = told.message, mayHaveArrived = told.code == "key_used") } }
            }
            is Told.Trouble -> told.also { if (!ask.mayHaveArrived && !first.mayHaveArrived) outbox.changeTask(task.key) { it.copy(mayHaveArrived = false) } }
        }
    }

    /** The person's new yes to one that waits for them: as it was, or beginning at another moment. */
    suspend fun yes(key: String, begins: When? = null) {
        outbox.changeTask(key) {
            if (it.refused == null) it else it.copy(refused = null, isLate = false, yesAt = now(), begins = begins ?: if (it.isLate) it.begins.withoutTime() else it.begins)
        }
        _held.update { it - key }
    }

    /** Null: too late, Score may have it. */
    suspend fun takeBack(key: String): NewTask? = outbox.takeTask(key)?.also { _held.update { all -> all - key } }
}
