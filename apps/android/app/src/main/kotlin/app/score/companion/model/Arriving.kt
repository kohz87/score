package app.score.companion.model

import app.score.companion.core.api.About
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Question
import app.score.companion.core.told.Ledger
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/**
 * What began to wait while the person looks at the app. What waited when they opened it is in the bell already and isn't told. It needs no
 * notification of Android, so it is the same for every way of being told.
 */
class Arriving(private val state: MutableStateFlow<Inside>, private val phone: Phone) {
    /** What waited at the last reading; null: nothing was read since the app was opened. */
    private var known: Set<String>? = null
    private var led: CameFor? = null

    /** The last to come stands first in `fresh`. Of those that came together: a task, which has no time, and then the newest. */
    fun read(inside: Inside) {
        val ids = inside.waiting.sortedByDescending { (it as? Approval)?.at ?: (it as? Question)?.at ?: "~" }.mapTo(LinkedHashSet(), ::noticeIdOf)
        val before = known
        known = ids
        // "Something needs me" is off under "May interrupt me": then this doesn't interrupt either.
        val new = if (before == null || inside.device?.settings?.waits == false) emptySet() else ids - before
        state.update { it.copy(fresh = new + it.fresh.intersect(ids)) }
    }

    /** The person looked at it or put it away, or its time is over. */
    fun seen() = state.update { it.copy(fresh = emptySet()) }

    /** The bell opens at this card, the way a notification leads there. */
    fun look(id: String) {
        led = CameFor(id, Ledger.WAITS, About("other", id), phone.now()).also { phone.telling.cameFor.value = it }
        seen()
    }

    /** Where a notification leads stays: the app is left for a moment while Android opens it. */
    fun left() {
        led?.let { phone.telling.cameFor.compareAndSet(it, null) }
        led = null
        known = null
        seen()
    }
}
