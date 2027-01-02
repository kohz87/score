package app.score.companion.core.drawn

/**
 * Who may draw now. Android draws all of an app's pages in one other process, so one page that never ends holds up every other, and when that
 * process is ended all of them are gone. So they begin one after the other, and it is known whose fault it was: that of the one which was just
 * beginning. When all had begun, nobody can know; then each page whose scripts run has one try more. What was given up is known by its words, so that
 * scrolling away and back doesn't begin it again.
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
    fun isGivenUp(what: String): Boolean = what in givenUp

    /** Its first picture is there. */
    fun drew(id: Any) {
        all[id]?.takeIf { it.state == State.BEGINS }?.state = State.DRAWN
        next()
    }

    /** Only this one can't be drawn, and the others go on. */
    fun fail(id: Any) {
        all[id]?.let { giveUp(it.what) }
        next()
    }

    /** The process that draws is gone, with all that was drawn. */
    fun ended() {
        val beginning = all.values.find { it.state == State.BEGINS }
        if (beginning != null) giveUp(beginning.what)
        else for (what in all.values.filter { it.state == State.DRAWN && it.hasScripts }.map { it.what }.distinct()) {
            strikes[what] = (strikes[what] ?: 0) + 1
            if (strikes.getValue(what) > 1) giveUp(what)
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
    }

    private fun giveUp(what: String) {
        givenUp += what
        while (givenUp.size > MOST_KNOWN) givenUp.remove(givenUp.first())
        all.values.removeAll { it.what == what }
    }

    private fun next() {
        if (isResting) return
        // What came last is what the person looks at.
        val near = all.values.toList().takeLast(most)
        for (one in all.values) if (one !in near) one.state = State.WAITS
        if (near.none { it.state == State.BEGINS }) near.lastOrNull { it.state == State.WAITS }?.state = State.BEGINS
    }

    companion object {
        /** As many as stand on one screen, and a little more. */
        const val MOST = 8
        private const val MOST_KNOWN = 200
    }
}
