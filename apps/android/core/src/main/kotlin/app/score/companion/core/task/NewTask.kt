package app.score.companion.core.task

import app.score.companion.core.api.NewTaskRequest
import app.score.companion.core.api.instant
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.TimeUnit
import kotlinx.serialization.Serializable

/** What a task needs at least, and at most. */
const val LONGEST_TITLE = 1_000
const val LONGEST_WORDS = 16_000

/** As long as Score itself lets a time count that it couldn't keep (decision 229). After that nothing starts without a new yes. */
private val LATE_MS = TimeUnit.HOURS.toMillis(12)

/**
 * A task that the person wrote on this phone and that Score doesn't have yet. Its `key` stays the same for good, so there is never a second
 * one of it, whatever was sent how often.
 */
@Serializable
data class NewTask(
    val key: String, val title: String, val text: String = "", val agentId: String? = null, val begins: When = When(),
    /** Null: neither chosen nor known here, so Score's own setting counts. */
    val check: Boolean? = null,
    /** When it was written, and when the person last said that it may start; in milliseconds. */
    val at: Long = 0, val yesAt: Long = at,
    /** Only its answer may be missing. Then it can't be taken back; Score is asked with the same key. */
    val mayHaveArrived: Boolean = false,
    /** Why it waits for the person. */
    val refused: String? = null,
    /** With `refused`: only its time is over, and a new yes is all it needs. */
    val isLate: Boolean = false,
    /** How far Score's clock was before this phone's when it refused this as late. A phone that is far behind would never be on time. */
    val scoreIsAhead: Long = 0,
    /** Words of another app that stand in it. Such a task starts only by the person's signed Start, whatever `begins` says. */
    val shared: String? = null,
) {
    private val starts: When get() = if (shared == null) begins else When(When.MYSELF)

    /** Until then it may be made and start by itself; null: it starts only when the person presses Start. */
    val deadline: Long? get() = when {
        !starts.startsAlone -> null
        begins.at != null -> instant(begins.at).toEpochMilli()
        else -> yesAt + LATE_MS
    }

    /** Score refuses a time that has passed by itself; of the others it is told how long they count, by its own clock. */
    internal fun toRequest() = NewTaskRequest(
        key, title, text.ifBlank { null }, agentId, starts, check, deadline.takeIf { begins.at == null }?.let { Instant.ofEpochMilli(it + scoreIsAhead).toString() }, shared,
    )
}

/** What stands on the page "New task" and isn't sent. */
@Serializable
data class TaskForm(val title: String = "", val text: String = "", val agentId: String? = null, val begins: WhenForm = WhenForm(), val check: Boolean? = null, val shared: String? = null) {
    val isEmpty: Boolean get() = title.isBlank() && text.isBlank() && shared == null
}

/** Back on the page, for one that was taken back. */
fun NewTask.toForm(zone: ZoneId) = TaskForm(title, text, agentId, formOf(begins, zone), check, shared)

/** Changes to a task that is there. Null: this stays as it is. */
data class TaskChange(val agentId: String? = null, val begins: When? = null, val check: Boolean? = null)
