package app.score.companion.core.drawn

/**
 * Who may draw now. Android draws all of an app's pages in one other process, so one page that never ends holds up every other, and when that
 * process is ended all of them are gone. So they begin one after the other. If the one that was beginning was alone with pictures without scripts, it
 * was its fault. If a page whose scripts run was already there, it may have been that page's: then the one that was beginning is tried once more with
 * nothing beside it. Does it end again, it is given up; is it drawn, each of those pages gets a strike, as it does when nothing was beginning. The
 * second strike is the last, also for a good page that stood beside a bad one. So each end brings a strike or the last try of something, and it
 * can't go on for ever. What was given up is known by its words, so that scrolling away and back doesn't begin it again.
 *
 * `id`: one place on the screen; `what`: the words that are drawn there.
 */
class Turns(private val most: Int = MOST) {
    enum class State { WAITS, BEGINS, DRAWN }
    private class One(val what: String, val hasScripts: Boolean, var state: State = State.WAITS)

    /** In the order they came. */
    private val all = LinkedHashMap<Any, One>()
    private val strikes = HashMap<String, Int>()
    private val givenUp = LinkedHashSet<String>()
    private var isResting = false
    /** What is tried with nothing beside it, and the pages that are to blame if it is drawn. */
    private var alone: String? = null
    private var suspects = emptyList<String>()

    fun enter(id: Any, what: String, hasScripts: Boolean) {
        if (all[id]?.what == what) return
        all.remove(id)
        if (what !in givenUp) all[id] = One(what, hasScripts)
        next()
    }

    fun leave(id: Any) {
        all.remove(id)
        next()
    }

    /** Null: it isn't to be drawn, for it isn't there or was given up. */
    fun stateOf(id: Any): State? = all[id]?.state

    /** Its first picture is there. */
    fun drew(id: Any) {
        val one = all[id]?.takeIf { it.state == State.BEGINS } ?: return
        one.state = State.DRAWN
        if (one.what == alone) {
            alone = null
            suspects.forEach(::strike)
        }
        next()
    }

    /** The process that draws is gone, with all that was drawn. */
    fun ended() {
        val beginning = all.values.find { it.state == State.BEGINS }
        val pages = all.values.filter { it.state == State.DRAWN && it.hasScripts && it.what != beginning?.what }.map { it.what }.distinct()
        if (beginning == null) pages.forEach(::strike)
        else if (pages.isEmpty()) giveUp(beginning.what)
        else {
            alone = beginning.what
            suspects = pages
        }
        for (one in all.values) one.state = State.WAITS
        next()
    }

    /** The app is off the screen: nothing is drawn, and what comes back begins anew. */
    fun rest() {
        isResting = true
        for (one in all.values) one.state = State.WAITS
    }

    fun goOn() {
        isResting = false
        next()
    }

    /** The person wants it once more. */
    fun again(what: String) {
        givenUp.remove(what)
        strikes.remove(what)
    }

    fun forget() {
        all.clear()
        strikes.clear()
        givenUp.clear()
        alone = null
    }

    private fun strike(what: String) {
        strikes[what] = (strikes[what] ?: 0) + 1
        if (strikes.getValue(what) > 1) giveUp(what)
    }

    private fun giveUp(what: String) {
        givenUp += what
        while (givenUp.size > MOST_KNOWN) givenUp.remove(givenUp.first())
        all.values.removeAll { it.what == what }
    }

    private fun next() {
        if (isResting) return
        // Given up, or nobody looks at it any more.
        val single = all.values.lastOrNull { it.what == alone }
        if (single == null) alone = null
        // What came last is what the person looks at.
        val near = if (single == null) all.values.toList().takeLast(most) else listOf(single)
        for (one in all.values) if (one !in near) one.state = State.WAITS
        if (near.none { it.state == State.BEGINS }) near.lastOrNull { it.state == State.WAITS }?.state = State.BEGINS
    }

    companion object {
        /** As many as stand on one screen, and a little more. */
        const val MOST = 8
        private const val MOST_KNOWN = 200
    }
}
