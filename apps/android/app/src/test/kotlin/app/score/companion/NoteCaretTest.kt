package app.score.companion

import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import app.score.companion.core.note.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Where letters go while somebody else writes, and while a table is one or isn't. */
class NoteCaretTest : OnANote() {
    private val table = "Above\n\n| a | b |\n| --- | --- |\n| c | d |\n| e | f |\n"

    @Test
    fun `others change the line above and the line below, and the caret stays in its own`() {
        write("one\ntwo\nmine¦ rest\nfour\nfive\n")
        elsewhere("ONE\ntwo\nmine rest\nfour\nFIVE more\n")
        assertEquals("ONE\ntwo\nmine¦ rest\nfour\nFIVE more\n", marked())
        type("X")
        pass(3)
        assertEquals("ONE\ntwo\nmineX rest\nfour\nFIVE more\n", inScore)
    }

    @Test
    fun `others change words on both sides of the caret in its own line`() {
        write("some words, mine¦ and more of them\n")
        elsewhere("Some words, mine and less of them\n")
        type("X")
        pass(3)
        assertEquals("Some words, mineX and less of them\n", inScore)
    }

    @Test
    fun `a row comes in above, and the letters stay in their cell`() {
        open(table)
        cell(1, 2, 0)
        type("1")
        pass(3)
        elsewhere(inScore.replace("| c | d |", "| new | row |\n| c | D |"))
        assertEquals(3 to 0, note.cell)
        type("2")
        pass(3)
        assertEquals("Above\n\n| a | b |\n| --- | --- |\n| new | row |\n| c | D |\n| e12 | f |\n", inScore)
        elsewhere(inScore.replace("| new | row |\n| c | D |\n", ""))
        assertEquals(1 to 0, note.cell)
        type("3")
        pass(3)
        assertEquals("Above\n\n| a | b |\n| --- | --- |\n| e123 | f |\n", inScore)
    }

    @Test
    fun `a column comes in before, and the letters stay in their cell`() {
        open(table)
        cell(1, 2, 1)
        elsewhere("Above\n\n| n | a | b |\n| --- | --- | --- |\n| n | c | d |\n| n | e | f |\n")
        type("!")
        pass(3)
        assertTrue(inScore, "| n | e | f! |" in inScore)
    }

    @Test
    fun `a cell takes code, and stays a cell until it is left`() {
        open(table)
        cell(1, 1, 0)
        type(" `ls` y")
        pass(3)
        assertTrue(inScore, "| c `ls` y | d |" in inScore)
        type(" `x")
        // The next cell of a table that isn't regular now.
        compose.onNodeWithContentDescription("Row 3, column 1").performClick()
        compose.waitForIdle()
        type("z")
        now { note.leave(note.writing!!) }
        pass(3)
        assertTrue(inScore, "| c `ls` y `x | d |\n| ez | f |" in inScore)
    }

    @Test
    fun `a table that becomes regular under the keyboard keeps its field until it is left`() {
        write("Top\n\n| a | b |\n| --- | --- |\n| c ¦\n\nend\n")
        type("| dog")
        pass(3)
        assertEquals("Top\n\n| a | b |\n| --- | --- |\n| c | dog\n\nend\n", inScore)
        assertEquals(null, note.cell)
        go(note.laid.ids.lastIndex) { 0 }
        assertEquals(Kind.TABLE, note.laid.pieces[1].kind)
        compose.onNodeWithContentDescription("Row 2, column 2").assertExists()
    }

    @Test
    fun `others make a grid of my table, and a field of my grid, and no letter goes astray`() {
        write("Top\n\n| a | b |\n| --- | --- |\n| c¦\n\nend\n")
        elsewhere("TOP\n\n| a | b |\n| --- | --- |\n| c | d |\n\nend\n")
        type("at")
        pass(3)
        assertEquals("TOP\n\n| a | b |\n| --- | --- |\n| cat | d |\n\nend\n", inScore)
        go(note.laid.ids.lastIndex) { 0 }
        cell(1, 1, 0)
        elsewhere("TOP\n\n| a | b |\n| --- | --- |\n| new\n| cat | d |\n\nend\n")
        type("s")
        pass(3)
        assertEquals("TOP\n\n| a | b |\n| --- | --- |\n| new\n| cats | d |\n\nend\n", inScore)
    }

    @Test
    fun `a table or a picture put in elsewhere leaves my line under the keyboard`() {
        write("mine¦\n\nend\n")
        elsewhere("New\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nmine\n\nend\n")
        type("s")
        pass(3)
        elsewhere(inScore.replace("mines", "mines\n\n```\ncode\n```"))
        type("!")
        pass(3)
        assertEquals("New\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nmines!\n\n```\ncode\n```\n\nend\n", inScore)
    }
}
