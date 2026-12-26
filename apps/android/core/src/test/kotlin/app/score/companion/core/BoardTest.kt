package app.score.companion.core

import app.score.companion.core.api.Agent
import app.score.companion.core.api.Cost
import app.score.companion.core.api.Start
import app.score.companion.core.api.Task
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.scoreJson
import app.score.companion.core.task.COLUMNS
import app.score.companion.core.task.Filter
import app.score.companion.core.task.columnOf
import app.score.companion.core.task.costWords
import app.score.companion.core.task.filtered
import app.score.companion.core.task.tookWords
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardTest {
    private val agents = listOf("lead", "builder").associateWith {
        scoreJson.decodeFromString<Agent>("""{"id":"$it","name":"${it.replaceFirstChar(Char::uppercase)}","role":"","color":"#123456","shape":"circle","state":"idle","doing":null}""")
    }
    private fun task(id: String, column: String = "todo", agentId: String? = null, title: String = id, start: Start? = null) =
        Task(id, "T-$id", title, column, agentId, null, null, "2026-12-26T10:00:00.000Z", start)

    @Test
    fun `each task stands in one column, and a filter only takes away`() = forAll(1_000) { random ->
        val all = List(random.nextInt(40)) { n ->
            val start = if (random.nextInt(3) == 0) Start(random.nextBoolean(), "2026-12-2${random.nextInt(7, 9)}T0${random.nextInt(9)}:00:00.000Z") else null
            task("$n", random.one(COLUMNS).first, random.one(listOf(null, "lead", "builder")), random.text(8, "ab é"), start)
        }
        val filter = Filter(random.one(listOf(null, "lead")), random.text(3, "ab é"))
        val shown = filtered(all, filter, agents)
        assertEquals(shown.toSet(), COLUMNS.flatMap { (column, _) -> columnOf(shown, column) }.also { assertEquals(shown.size, it.size) }.toSet())
        for (one in all) {
            val fits = (filter.agentId == null || one.agentId == filter.agentId) &&
                filter.words.split(' ').all { word -> listOf(one.title, one.key, agents[one.agentId]?.name.orEmpty()).any { word in it.lowercase() } }
            assertEquals(fits, one in shown)
        }
        // The next one due comes first; the rest keeps Score's order.
        val due = columnOf(all, "todo").mapNotNull { it.start?.takeIf(Start::wanted)?.due }
        assertEquals(due.sorted(), due)
        assertEquals(all.filter { it.column == "done" }, columnOf(all, "done"))
    }

    @Test
    fun `it is found by its key, its agent and what its card says`() {
        val all = listOf(task("12", agentId = "builder", title = "Compare plans"), task("13", title = "Plan the week"))
        fun found(words: String) = filtered(all, Filter(words = words), agents).map { it.id }
        assertEquals(listOf("12"), found("t-12"))
        assertEquals(listOf("12"), found(" BUILDER  plan "))
        assertEquals(listOf("12", "13"), found("plan"))
        assertEquals(emptyList<String>(), found("nothing"))
        assertFalse(Filter(words = "  ").isOn)
    }

    @Test
    fun `how long and how much, never more than is known`() {
        assertEquals(listOf("1 second", "59 seconds", "1 min", "2 min", "1 h", "2 h 5 min"), listOf(0L, 59, 60, 95, 3_590, 7_500).map(::tookWords))
        assertNull(costWords(null))
        assertEquals("Cost unknown", costWords(Cost()))
        assertEquals("$0.00", costWords(Cost(0.0)))
        assertEquals("$1,234.50", costWords(Cost(1234.5)))
        assertEquals("About $0.12", costWords(Cost(0.12, estimated = true)))
        assertEquals("At least $0.12", costWords(Cost(0.12, estimated = true, atLeast = true)))
        assertEquals("Less than $0.01", costWords(Cost(0.001)))
        assertEquals("Cost partly unknown", costWords(Cost(0.001, atLeast = true)))
    }

    @Test
    fun `a task of an older Score is read, and nothing of it can be pressed`() {
        val old = scoreJson.decodeFromString<TaskDetail>("""{"id":"t","title":"x","agentId":null,"chatId":null,"doneAt":null,"result":null,"new":{"a":[1]}}""")
        assertTrue(old.moves.isEmpty() && old.edits.isEmpty() && !old.canChange("who") && old.move("start") == null)
    }
}
