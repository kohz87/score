package app.score.companion.model

import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.Yes
import app.score.companion.core.api.Approval
import app.score.companion.core.api.lineOf
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The person's yes or no to an approval. Nothing of it is kept for later: without Score it says so, and nothing was answered. */
class Deciding(
    private val reading: Reading, private val live: Live, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope,
    private val phone: Phone, private val say: (String) -> Unit,
) {
    fun saw(id: String, now: Glimpse) = review(id) { _, review -> review.saw(now) }

    fun tick(id: String, n: Int, on: Boolean) = review(id) { card, review -> review.tick(card, n, on) }

    private fun review(id: String, change: (Approval, Review) -> Review) = state.update { all ->
        val (card, review) = all.approval(id) to all.reviews[id]
        val new = if (card == null || review == null) review else change(card, review)
        if (new == null || new == review) all else all.copy(reviews = all.reviews + (id to new))
    }

    /** Lets nothing happen, so nobody is asked who they are. */
    fun refuse(id: String) = once(id) {
        when (val told = reading.api.refuse(id)) {
            is Told.Good -> gone(id, "Refused.")
            is Told.Refused -> say(told.message)
            else -> lost(id, told as Told.Trouble)
        }
    }

    /** Only for the very card that was read to its end, as Score has it at this moment. `forJob`: for the rest of the job, to what it says that covers. */
    fun approve(id: String, forJob: Boolean = false) = once(id) {
        val card = state.value.approval(id) ?: return@once say(ANSWERED)
        val yes = state.value.reviews[id]?.run { if (forJob) yesForJob(card) else yes(card) } ?: return@once say("Read all of it first.")
        val phoneId = state.value.device?.id ?: return@once say("Score wasn’t reached yet. Nothing was approved.")
        when (val now = reading.one(Part.WAITING)) {
            is Told.Good -> state.update(now.value)
            is Told.Trouble -> return@once say("${sentenceOf(now)} Nothing was approved.")
        }
        val fresh = state.value.approval(id) ?: return@once say(ANSWERED)
        if (fresh.digest != yes.digest || (yes.covers != null && fresh.forJob != yes.covers)) return@once say("This changed since you read it. Look at it again.")
        val bytes = yes.bytes(phoneId)
        val signed = if (yes.covers == null) phone.approve(card.title, bytes)
            else phone.approve("Allow for this job?", bytes, "${lineOf(card.agentName, 60)} may do this without asking again:\n${yes.covers}")
        when (signed) {
            is Signed.Not -> say(notSigned(signed.failure, "Nothing was approved."))
            is Signed.Good -> {
                // The person has just shown who they are.
                phone.lock.opened()
                send(id, yes, signed.signature)
            }
        }
    }

    private suspend fun send(id: String, yes: Yes, signature: ByteArray) {
        when (val told = reading.api.approve(yes, signature)) {
            is Told.Good -> gone(id, if (yes.covers == null) "Approved." else "Allowed for this job.")
            is Told.Refused -> say(told.message)
            else -> lost(id, told as Told.Trouble)
        }
    }

    /** Pressed twice it counts once. */
    private fun once(id: String, go: suspend () -> Unit) {
        if (id in state.value.answering) return
        state.update { it.copy(answering = it.answering + id) }
        scope.launch {
            try { go() } finally {
                state.update { it.copy(answering = it.answering - id) }
                live.touch(null, Part.WAITING, Part.HOME)
            }
        }
    }

    private fun gone(id: String, sentence: String) {
        state.update { it.copy(waiting = it.waiting.filterNot { one -> one.id == id }) }
        say(sentence)
    }

    /** The answer didn't come back, so nobody knows whether the press arrived. Score is asked once what it has. */
    private suspend fun lost(id: String, trouble: Told.Trouble) {
        val now = if (trouble is Told.NotReached && trouble.failure.why != Why.NO_NETWORK) reading.one(Part.WAITING) else null
        if (now is Told.Good) state.update(now.value)
        say(
            when {
                now !is Told.Good && trouble is Told.NotReached && trouble.failure.why == Why.NO_NETWORK -> "This phone has no network. Nothing was answered."
                now !is Told.Good -> "${sentenceOf(trouble)} Look here again before you press once more."
                state.value.approval(id) == null -> "It no longer waits: Score has an answer."
                else -> "That didn’t arrive. It still waits, so press again."
            },
        )
    }

    private companion object {
        const val ANSWERED = "This was answered already."
    }
}

/** `end`: what didn't happen. */
internal fun notSigned(failure: Failure, end: String) = when (failure.why) {
    Why.FINGER_LOCKED -> "The fingerprint reader is locked after too many tries. Lock the phone and unlock it with your PIN. $end"
    Why.FINGER_KEY -> "This phone’s key for approvals doesn’t work any more. Unlink the phone under You › This phone and link it again. $end"
    else -> end
}
