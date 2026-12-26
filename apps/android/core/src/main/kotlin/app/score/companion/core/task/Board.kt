package app.score.companion.core.task

import app.score.companion.core.api.Agent
import app.score.companion.core.api.Cost
import app.score.companion.core.api.Task
import java.util.Locale

/** The four columns, with the words of Score's own board. */
val COLUMNS = listOf("todo" to "To do", "doing" to "Doing", "needs_you" to "Needs you", "done" to "Done")

/** Which tasks the person wants to see. */
data class Filter(val agentId: String? = null, val words: String = "") {
    val isOn: Boolean get() = agentId != null || words.isNotBlank()
}

/** Every word of the search stands in its title, its key, its agent's name or in what its card says. */
fun filtered(all: List<Task>, filter: Filter, agents: Map<String, Agent>): List<Task> {
    val words = filter.words.lowercase().split(Regex("\\s+")).filter(String::isNotEmpty)
    if (!filter.isOn) return all
    return all.filter { task ->
        if (filter.agentId != null && task.agentId != filter.agentId) return@filter false
        val text = listOfNotNull(task.title, task.key, agents[task.agentId]?.name, task.said, task.note).joinToString("\n").lowercase()
        words.all { it in text }
    }
}

/** One column of it: Score's order, but in To do the next one due comes first. One of a column this app doesn't know stands in none. */
fun columnOf(all: List<Task>, column: String): List<Task> {
    val here = all.filter { it.column == column }
    if (column != "todo") return here
    val (timed, others) = here.partition { it.start?.wanted == true && it.start.due != null }
    return timed.sortedBy { checkNotNull(it.start?.due) } + others
}

/** "12 seconds", "14 min", "2 h 5 min". */
fun tookWords(seconds: Long): String {
    if (seconds < 60) return maxOf(1, seconds).let { if (it == 1L) "1 second" else "$it seconds" }
    val minutes = (seconds + 30) / 60
    if (minutes < 60) return "$minutes min"
    return if (minutes % 60 == 0L) "${minutes / 60} h" else "${minutes / 60} h ${minutes % 60} min"
}

/** Null: no work was done, so there is nothing to say. An amount never says more than is known. */
fun costWords(cost: Cost?): String? {
    val usd = cost?.run { usd ?: return "Cost unknown" } ?: return null
    val amount = if (usd > 0 && usd < 0.01) "less than $0.01" else "$" + String.format(Locale.ENGLISH, "%,.2f", usd)
    return when {
        cost.atLeast -> if (amount.startsWith("less")) "Cost partly unknown" else "At least $amount"
        cost.estimated -> "About $amount"
        else -> amount.replaceFirstChar(Char::uppercase)
    }
}
