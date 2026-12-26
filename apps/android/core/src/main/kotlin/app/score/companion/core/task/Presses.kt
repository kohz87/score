package app.score.companion.core.task

import java.util.UUID

/** What was pressed: the same press for the same task as it stood on the screen, with the same words, is one press. */
data class Press(val taskId: String, val action: String, val seen: String, val text: String? = null, val change: TaskChange? = null)

/** A press on its way, as it was first sent: with the same key the same has to be said. */
class Going(val press: Press, val key: String)

/** They move nothing and are for the task whatever happened to it, so Score looks at no `seen`. */
private val AT_ANY_TIME = listOf("comment", "opened")

/**
 * The key of each press that Score hasn't answered yet. Pressed again it goes with the same key, so Score does it once, also when only the
 * answer was lost. An answer of any kind ends it.
 */
class PressKeys(private val fresh: () -> String = { UUID.randomUUID().toString() }) {
    private val open = LinkedHashMap<Press, String>()

    fun of(press: Press): Going {
        while (open.size > MOST) open.remove(open.keys.first())
        // A comment that arrived changes its task, and pressed again for the task as it is now it would be another one.
        val first = if (press.action in AT_ANY_TIME) open.keys.find { it.copy(seen = press.seen) == press } ?: press else press
        return Going(first, open.getOrPut(first, fresh))
    }

    fun answered(press: Press) { open.remove(press) }

    private companion object { const val MOST = 100 }
}
