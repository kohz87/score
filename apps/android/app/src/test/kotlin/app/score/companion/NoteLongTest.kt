package app.score.companion

import androidx.compose.ui.test.onAllNodesWithContentDescription
import app.score.companion.core.note.Kind
import app.score.companion.core.note.Spot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Long tables and long code: only what is seen is drawn. It prints what a letter takes on this computer. */
class NoteLongTest : OnANote() {
    private fun ms(what: () -> Unit) = System.nanoTime().let { what(); (System.nanoTime() - it) / 1_000_000 }
    private fun letters() = (1..12).map { ms { now { keyboard0().commitText("x", 1) }; compose.waitForIdle() } }

    private fun table(rows: Int) {
        val took = ms { open("Top\n\n| a | b | c | d | e |\n|---|---|---|---|---|\n" + (1..rows).joinToString("") { "| cell $it | two words | three | four | five |\n" } + "\nend\n") }
        cell(note.laid.pieces.indexOfFirst { it.kind == Kind.TABLE }, 1, 0)
        val all = letters()
        println("A table of $rows rows and 5 columns: opened in $took ms, letters ${all.sorted()} ms")
        assertTrue("| cell 1${"x".repeat(12)} |" in note.laid.text)
        val drawn = compose.onAllNodesWithContentDescription("Row ", substring = true).fetchSemanticsNodes().size
        assertTrue("$drawn cells are drawn", drawn <= 200)
    }
    @Test fun `a table of ten rows`() = table(10)
    @Test fun `a table of a hundred rows`() = table(100)
    @Test fun `a table of three hundred rows`() = table(300)

    @Test
    fun `four thousand lines of code`() {
        val code = "```\n" + (1..4_000).joinToString("") { "line $it of a log with some words in it\n" } + "```\n"
        val took = ms { open("Top\n\n$code\nend\n") }
        now { note.go = Spot(note.laid.ids[note.laid.pieces.indexOfFirst { it.kind == Kind.CODE }], 10) }
        compose.waitForIdle()
        val all = letters()
        println("Code of 4,000 lines: opened in $took ms, letters ${all.sorted()} ms")
        assertEquals("Top\n\n$code\nend\n".replaceRange(15, 15, "x".repeat(12)), note.laid.text)
        assertTrue(compose.onAllNodesWithContentDescription("Written as it is").fetchSemanticsNodes().size < 6)
    }
}
