package app.score.companion.model

import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.StartYes
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.talk.Comment
import app.score.companion.core.talk.PASSING
import app.score.companion.core.task.Going
import app.score.companion.core.task.Press
import app.score.companion.core.task.PressKeys
import app.score.companion.core.task.TaskChange
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * What the person does with a task that is there. It is for the task as it stood on the screen when they pressed: Score refuses it for one
 * that moved on. Nothing of it is kept for later, so that nothing starts or stops when nobody looks; only of a comment its key is, for one
 * that was lost would else stand there twice.
 */
class Acting(
    private val reading: Reading, private val live: Live, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope,
    private val phone: Phone, private val say: (String) -> Unit, private val sent: (box: String) -> Unit,
) {
    private val keys = PressKeys()
    private val opened = mutableSetOf<Pair<String, String>>()

    fun press(task: TaskDetail, action: String, text: String? = null) = once(task.id) {
        val press = Press(task.id, action, task.changedAt, text)
        val comment = if (action == "comment" && text != null) boxOf(task.id, action) else null
        val before = phone.outbox.comments.find { it.box == comment && it.text == text }
        val going = if (before == null) keys.of(press) else Going(press.copy(seen = before.seen), before.key)
        if (comment != null) troubleOf { phone.outbox.addComment(Comment(comment, going.key, going.press.seen, checkNotNull(text))) }?.let { return@once say("$it Nothing was sent.") }
        val told = reading.api.act(task.id, going.key, action, going.press.seen, text)
        val isGood = ended(going.press, told)
        // Any answer of Score ends it; only of an error of its own nobody knows what it did.
        if (comment != null && (isGood || told is Told.Refused && told.code !in PASSING)) troubleOf { phone.outbox.keepComments { it.box != comment || !isGood && it.key != going.key } }
        if (!isGood) return@once
        if (text != null) sent(boxOf(task.id, action))
        if (action == "archive") state.update { if (it.outcome?.taskId == task.id) it.copy(outcome = Outcome.Not(task.id, "It is archived.")) else it }
        DONE[action]?.let(say)
    }

    fun edit(task: TaskDetail, change: TaskChange) = once(task.id) {
        val press = Press(task.id, "edit", task.changedAt, change = change)
        ended(press, reading.api.edit(task.id, keys.of(press).key, task.changedAt, change))
    }

    /** Its result stands on the screen, so it isn't new any more. Without Score it stays new, and nobody has to hear that. */
    fun opened(task: TaskDetail) {
        if (!task.resultNew || !opened.add(task.id to task.changedAt)) return
        scope.launch {
            val going = keys.of(Press(task.id, "opened", task.changedAt))
            val told = reading.api.act(task.id, going.key, going.press.action, going.press.seen)
            if (told is Told.Good) live.touch(null, Part.TASKS) else opened.remove(task.id to task.changedAt)
        }
    }

    private fun ended(press: Press, told: Told<*>): Boolean {
        when (told) {
            is Told.Good -> keys.answered(press)
            // Score looked at it and did nothing; the next press is a new one. After an error of its own nobody knows, and it stays the same.
            is Told.Refused -> { if (told.code !in PASSING) keys.answered(press); say(told.message) }
            is Told.NotReached -> say(if (told.failure.why == Why.NO_NETWORK) "This phone has no network. Nothing was changed." else "Score didn’t answer. Look here again; pressed once more it still counts once.")
            is Told.Trouble -> say(sentenceOf(told))
        }
        return told is Told.Good
    }

    // The Start that is signed

    fun saw(taskId: String, seen: Glimpse) = state.update { all ->
        val now = all.starting?.takeIf { it.taskId == taskId }?.saw(seen)
        if (now == null || now == all.starting) all else all.copy(starting = now)
    }

    /** Only for the very card that was read to its end, as Score has it at this moment. `now`: without the time or the tasks it waits for. */
    fun start(taskId: String, now: Boolean) = once(taskId) {
        val card = cardOf(taskId) ?: return@once say(GONE)
        val yes = state.value.starting?.yes(card, now) ?: return@once say("Read all of it first.")
        val phoneId = state.value.device?.id ?: return@once say("Score wasn’t reached yet. $NOT_STARTED")
        when (val told = reading.api.task(taskId)) {
            is Told.Good -> state.update { it.withTask(told.value) }
            is Told.Trouble -> return@once say("${sentenceOf(told)} $NOT_STARTED")
        }
        val fresh = cardOf(taskId) ?: return@once say(GONE)
        if (fresh.digest != yes.digest) return@once say("This changed since you read it. Look at it again.")
        when (val signed = phone.approve(card.title, yes.bytes(phoneId))) {
            is Signed.Not -> say(notSigned(signed.failure, NOT_STARTED))
            is Signed.Good -> {
                // The person has just shown who they are.
                phone.lock.opened()
                start(yes, signed.signature)
            }
        }
    }

    private suspend fun start(yes: StartYes, signature: ByteArray) = when (val told = reading.api.start(yes, signature)) {
        is Told.Good -> told.value.tasks.singleOrNull { it.id == yes.taskId }.let { say(if (it?.state == "started") "Started." else it?.message ?: NOT_STARTED) }
        is Told.Refused -> say(told.message)
        is Told.NotReached -> say(if (told.failure.why == Why.NO_NETWORK) "This phone has no network. $NOT_STARTED" else "Score didn’t answer. Look here again before you press once more.")
        is Told.Trouble -> say("${sentenceOf(told)} $NOT_STARTED")
    }

    private fun cardOf(taskId: String) = (state.value.outcome as? Outcome.There)?.task?.takeIf { it.id == taskId }?.starting

    /** Pressed twice it counts once, and one thing after the other. */
    private fun once(taskId: String, go: suspend () -> Unit) {
        if (taskId in state.value.answering) return
        state.update { it.copy(answering = it.answering + taskId) }
        scope.launch {
            try { go() } finally {
                state.update { it.copy(answering = it.answering - taskId) }
                live.touchTask()
            }
        }
    }

    private companion object {
        const val GONE = "It doesn’t wait for a Start any more."
        const val NOT_STARTED = "Nothing was started."
        val DONE = mapOf(
            "answer" to "Sent. It goes on when its agent is free.", "request_changes" to "Sent. It goes on when its agent is free.",
            "comment" to "Added.", "stop" to "Stopped. It is in To do.", "archive" to "Archived.",
        )
    }
}
