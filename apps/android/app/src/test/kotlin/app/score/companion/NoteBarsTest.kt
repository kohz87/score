package app.score.companion

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The bars of a note at each width that is drawn: what is wider than the page shows that it slides. */
class NoteBarsTest : OnANote() {
    private val tools = listOf("Undo", "Link a note", "Checkbox", "Photo", "Heading", "List", "Table", "Bold", "Italic", "Tag")
    private val ofTable = listOf("Undo", "Remove this row", "Add a row", "Remove this column", "Add a column", "Delete the table")

    /** Where each tool begins and ends, in dp from the bar's edge; also what isn't seen. */
    private fun places(names: List<String>) = names.map { name -> compose.onNode(hasContentDescription(name) and SemanticsMatcher.keyIsDefined(androidx.compose.ui.semantics.SemanticsActions.OnClick)).fetchSemanticsNode().let { it.positionInRoot.x to it.size } }
    private val density get() = compose.density.density

    private fun half(names: List<String>) {
        val all = places(names)
        assertEquals("In this order", names, names.sortedBy { all[names.indexOf(it)].first })
        for ((_, size) in all) assertTrue("$size", size.width >= 47.5 * density && size.height >= 47.5 * density)
        val edge = compose.onRoot0().right - 10 * density
        if (all.last().run { first + second.width } <= edge) return
        val cut = all.singleOrNull { (left, size) -> left < edge && left + size.width > edge }
        assertTrue("One is cut by the edge at $edge: ${all.map { it.first }}", cut != null)
        assertEquals("In its middle", .5f, (edge - cut!!.first) / cut.second.width, .06f)
    }
    private fun androidx.compose.ui.test.junit4.ComposeTestRule.onRoot0(): Rect = onNode(androidx.compose.ui.test.isRoot()).fetchSemanticsNode().boundsInRoot

    private fun both(letters: Float = 1f) {
        write("Words¦\n\n| a | b |\n| --- | --- |\n| c | d |\n", letters)
        half(tools)
        cell(note.laid.ids.indexOfFirst { note.laid.grid(it) != null }, 1, 0)
        half(ofTable)
        assertEquals(0, compose.onAllNodesWithContentDescription("Photo").fetchSemanticsNodes().size)
    }

    @Test @Config(qualifiers = "w320dp-h569dp") fun `a small phone`() = both()
    @Test @Config(qualifiers = "w320dp-h569dp") fun `a small phone with large letters`() = both(2f)
    @Test @Config(qualifiers = "w360dp-h740dp") fun `a usual phone`() = both()
    @Test @Config(qualifiers = "w393dp-h852dp") fun `a newer phone`() = both()
    @Test @Config(qualifiers = "w411dp-h891dp") fun `a large phone`() = both()
    @Test @Config(qualifiers = "w740dp-h360dp-land") fun `turned`() = both()

    @Test
    @Config(qualifiers = "w640dp-h320dp-land")
    fun `turned with the largest letters the note can be read over its bar`() {
        open((1..20).joinToString("\n\n") { "Line $it of the note" }, 2f)
        assertEquals(0, compose.onAllNodes(hasText("Files")).fetchSemanticsNodes().size)
        val bar = compose.onNodeWithContentDescription("Files").fetchSemanticsNode().boundsInRoot
        val title = compose.onNodeWithContentDescription("Title").fetchSemanticsNode().boundsInRoot
        assertTrue("$bar is no higher than a finger needs", bar.height <= 52 * density)
        assertTrue("The page above the bar is more than the bar: $title, $bar", bar.top - title.top > 2 * bar.height)
    }

    @Test
    fun `with room the bar has its words`() {
        open("Text")
        compose.onNodeWithText("Files").assertExists()
    }
}
