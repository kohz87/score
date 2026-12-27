package app.score.companion.core.note

/** Taking back, for the whole note: a list of changes and their opposites. Letters typed after each other within a second are one step. */
class Undo {
    private class Step(val done: MutableList<Change>, val back: MutableList<Change>, var at: Long, val isTyped: Boolean)

    private val past = ArrayList<Step>()
    private val future = ArrayList<Step>()

    val canUndo: Boolean get() = past.isNotEmpty()
    val canRedo: Boolean get() = future.isNotEmpty()

    /** `before`: the note as it was; `at`: milliseconds of any clock that only goes forward. The changes of one press come together. */
    fun did(before: NoteText, changes: List<Change>, at: Long, isTyped: Boolean) {
        if (changes.isEmpty()) return
        future.clear()
        val last = past.lastOrNull()?.takeIf { isTyped && it.isTyped && at - it.at <= TOGETHER_MS }
        val near = last?.done?.last()?.run { changes[0].from <= from + insert.length && changes[0].to >= from } == true
        val step = if (last != null && near) last else Step(mutableListOf(), mutableListOf(), at, isTyped).also { past += it }
        step.at = at
        var text = before
        for ((n, change) in changes.withIndex()) {
            step.done += change
            step.back += change.opposite(text)
            // A letter is one change: the whole note isn't written anew for it.
            if (n < changes.lastIndex) text = text.on(change)
        }
    }

    /** The text changed from elsewhere, so the places of the older steps are no longer true. */
    fun clear() {
        past.clear()
        future.clear()
    }

    /** The changes to do now, in this order. Empty: nothing to take back. */
    fun undo(): List<Change> = move(past, future) { it.back.asReversed().toList() }
    fun redo(): List<Change> = move(future, past) { it.done.toList() }

    private fun move(from: ArrayList<Step>, to: ArrayList<Step>, what: (Step) -> List<Change>): List<Change> {
        if (from.isEmpty()) return emptyList()
        // Not `removeLast`: before Android 15 a list has none.
        val step = from.removeAt(from.size - 1)
        // What is typed next is a step of its own.
        step.at = Long.MIN_VALUE / 2
        to += step
        return what(step)
    }

    private companion object { const val TOGETHER_MS = 1_000L }
}
