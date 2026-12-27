package app.score.companion

import android.content.ClipboardManager
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextRange
import app.score.companion.core.note.Spot
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** Written in one place of a note, and then the finger goes to another one: what was pressed has the keyboard, and the letters go there. */
@Config(qualifiers = "w411dp-h2400dp")
class NotePressTest : OnANote() {
    private fun table(rows: Int) = "| a | b |\n|---|---|\n" + (1..rows).joinToString("") { "| cell $it with some words | two words of row $it |\n" }
    private fun code(lines: Int) = "```\n" + (1..lines).joinToString("") { "line $it of a log with some words in it\n" } + "```\n"
    private fun words(paragraphs: Int) = (1..paragraphs).joinToString("") { "Paragraph $it with some words in it, enough to fill a line or even two of the page, as people write.\n\n" }

    @Test
    fun `half a pair of backticks in a cell doesn't take the next cell away`() {
        for (rows in listOf(5, 100)) {
            open("Top\n\n${table(rows)}\nend\n")
            cell(1, 1, 0)
            type(" `")
            compose.onNodeWithContentDescription("Row 4, column 2").performClick()
            type("ZZZ")
            assertTrue(note.laid.text, note.laid.text.lines().any { "ZZZ" in it && it.startsWith("| cell 3 ") })
        }
    }

    @Test
    fun `a longer first part of the code or the text doesn't take the one below it away`() {
        for ((all, name) in listOf("Top\n\n${code(160)}\nend\n" to "Written as it is", words(120) to "Text of the note")) for (letters in listOf(1, 20, 120, 1_600)) {
            open(all)
            go(if (name[0] == 'W') 1 else 0) { 10 }
            now { keyboard0().commitText("y".repeat(letters) + "\n\n" + "x".repeat(letters), 1) }
            compose.waitForIdle()
            val second = note.laid.ids[if (name[0] == 'W') 2 else 1]
            val was = note.textOf(second)
            compose.onNode(hasScrollToIndexAction()).performScrollToIndex(note.laid.itemOf(Spot(second, 0)))
            val at = compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().single { it.config[SemanticsProperties.EditableText].text == was }.boundsInRoot
            press(at.center.x, at.top + 60)
            type("ZZZ")
            assertEquals(second, note.writing)
            assertEquals(was, note.textOf(second).replace("ZZZ", ""))
        }
    }

    @Test
    @Config(qualifiers = "w411dp-h700dp")
    fun `rows that come in far above what is seen leave the keyboard in its cell and the page where one reads`() {
        open("Top\n\n${table(300)}\nend\n")
        for (above in listOf("| new | row |\n", "| new | row |\n".repeat(130))) {
            val row = (0..<note.laid.grid(note.laid.ids[1])!!.height).first { note.laid.grid(note.laid.ids[1])!!.words(it, 0).startsWith("cell 5 ") }
            cell(1, row, 0)
            type("k")
            pass(3)
            compose.onNode(hasScrollToIndexAction()).performScrollToIndex(250)
            compose.waitForIdle()
            fun seen() = compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().map { it.config[SemanticsProperties.EditableText].text to it.boundsInRoot.top }.filter { (words, _) -> "k" !in words }
            val was = seen()
            elsewhere(inScore.replaceFirst("| cell 1 ", above + "| cell 1 "))
            assertEquals(was, seen())
            type("l")
            assertTrue(note.laid.text.take(9_000), note.laid.text.lines().any { it.startsWith("| cell 5 ") && "kl |" in it })
            pass(3)
            assertTrue("kl |" in inScore)
        }
    }

    @Test
    @Config(qualifiers = "w411dp-h700dp")
    fun `pieces that come in far above leave the keyboard in its text, too`() {
        open("Top\n\n${table(150)}\nmine\n\n${table(150)}\nend\n")
        go(2) { note.textOf(note.laid.ids[2]).indexOf("mine") + 4 }
        type("k")
        pass(3)
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(280)
        compose.waitForIdle()
        elsewhere(inScore.replaceFirst("| cell 1 ", "| new | row |\n".repeat(9) + "| cell 1 "))
        type("l")
        assertTrue("minekl" in note.laid.text)
    }

    @Test
    fun `who writes without a pause sends the own words and gets the others' within ten seconds`() {
        val keys = write("one\n\nmine ¦\n\nfive\n")
        now { keys.setComposingText("w", 1) }
        compose.waitForIdle()
        now { pressed.here.score.note(PATH).put("ONE\n\nmine \n\nfive\n", "builder"); pressed.notes.moved(PATH) }
        val word = StringBuilder("w")
        repeat(16) { word.append('a' + it); now { keyboard0().setComposingText(word.toString(), 1) }; compose.waitForIdle(); pass(1) }
        assertTrue(inScore, inScore.startsWith("ONE\n\nmine wab"))
        assertTrue(note.laid.text, note.laid.text.startsWith("ONE\n"))
        assertEquals("mine", note.laid.text.lines()[2].take(4))
    }

    private fun copied() = compose.activity.getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.text?.toString()

    @Test
    fun `select all and copy in long code gives all of it, and TalkBack hears which part it is in`() {
        open("Top\n\n${code(200)}\nend\n")
        go(2) { 10 }
        now { keyboard0().performContextMenuAction(android.R.id.selectAll); keyboard0().performContextMenuAction(android.R.id.copy) }
        compose.waitForIdle()
        assertEquals(code(200).trimEnd(), copied())
        assertEquals(listOf("All of this code was copied, not only this part."), pressed.all.takeLast(1).map { it.removePrefix("say ") })
        val parts = note.laid.pieces.size - 2
        for (part in 1..2) compose.onNodeWithContentDescription("Written as it is, part $part of $parts").assertExists()
        go(2) { 10 }
        now { field.edit { selection = TextRange(0, 4) }; keyboard0().performContextMenuAction(android.R.id.copy) }
        compose.waitForIdle()
        assertEquals("line", copied())
    }

    @Test
    fun `a long press on a word opens the menu over it, and Copy takes the words with their marks`() {
        open("**bold** words\n")
        val field = compose.onNodeWithContentDescription("Text of the note")
        field.performTouchInput { longClick(Offset(20f, 20f)) }
        compose.waitForIdle()
        assertEquals(TextRange(0, 8), this.field.selection)
        now { keyboard0().performContextMenuAction(android.R.id.copy) }
        compose.waitForIdle()
        assertEquals("**bold**", copied())
    }

    @Test
    fun `under a finger nothing moves, and it goes on when the finger is gone`() {
        open("Top\n\n${table(5)}\nmine\n")
        val field = compose.onNodeWithContentDescription("Row 3, column 2")
        field.performTouchInput { down(center) }
        val was = note.laid.text
        elsewhere(inScore.replace("| cell 1 ", "| new | row |\n| cell 1 ").replace("Top", "TOP"))
        pass(1)
        assertEquals(was, note.laid.text)
        field.performTouchInput { up() }
        compose.waitForIdle()
        assertNotNull(editor())
        assertEquals(false, note.isPressed)
        pass(3)
        assertEquals(inScore, note.laid.text)
        assertEquals(3 to 1, note.cell)
    }

    private val signs = listOf("w", "some words ", "`", "\n\n", "\n```\n", "\n| y | z |\n|---|---|\n| 1 | 2 |\n", "|", "\n- ", "y".repeat(700), "a line of words\n".repeat(60))

    @Test
    fun `in any order of writing, pressing elsewhere and leaving, what is pressed keeps the keyboard and gets the letters`() {
        val inputs = hasSetTextAction()
        for (seed in 1..6) {
            val random = Random(seed)
            open(listOf(words(25), code(100), table(40), words(3), table(3), code(5), words(30)).shuffled(random).joinToString("\n"))
            repeat(25) { step ->
                val at = "seed $seed, step $step"
                when (random.nextInt(8)) {
                    0 -> { compose.onNode(hasScrollToIndexAction()).performScrollToIndex(random.nextInt(minOf(note.laid.ids.sumOf { note.laid.grid(it)?.height ?: 1 }, 60))); compose.waitForIdle() }
                    1 -> if (note.writing != null) {
                        compose.onNodeWithContentDescription("Done").performClick()
                        compose.waitForIdle()
                        assertNull(at, note.writing)
                    }
                    in 2..4 -> if (note.writing != null) { now { keyboard0().commitText(signs[random.nextInt(signs.size)], 1) }; compose.waitForIdle() }
                    else -> {
                        // Not the second press of two quick ones, which selects a word.
                        compose.mainClock.advanceTimeBy(1_000)
                        compose.waitForIdle()
                        val there = compose.onAllNodes(inputs).fetchSemanticsNodes().filter { it.layoutInfo.isPlaced && it.config.getOrNull(SemanticsProperties.ContentDescription) != listOf("Title") }
                        val one = there.filter { it.config.getOrNull(SemanticsProperties.Focused) == false }.ifEmpty { return@repeat }.random(random)
                        val says = one.config[SemanticsProperties.EditableText].text
                        val height = compose.activity.window.decorView.height
                        val y = one.boundsInRoot.center.y.toInt().coerceIn(120, height - 200)
                        if (y < one.boundsInRoot.top + 2 || y > one.boundsInRoot.bottom - 2) return@repeat
                        press(one.boundsInRoot.center.x, y.toFloat())
                        assertNotNull("$at: nobody has the keyboard after a press on: ${says.take(60)}", editor())
                        assertTrue("$at: written in a piece that isn't there", note.laid.indexOf(note.writing) >= 0)
                        val mark = "Q$step"
                        now { keyboard0().commitText(mark, 1) }
                        compose.waitForIdle()
                        val now = compose.onAllNodes(inputs and isFocused()).fetchSemanticsNodes().single().config[SemanticsProperties.EditableText].text
                        assertEquals(at, says, now.replaceFirst(mark, ""))
                        assertTrue(at, mark in note.laid.text)
                    }
                }
            }
            now { note.hearAll() }
            assertEquals("seed $seed", note.laid.text, note.laid.pieces.joinToString("") { note.laid.text.substring(it.from, it.to) })
        }
    }

    /** With the finger itself: what it presses may be higher than the page. */
    private fun press(x: Float, y: Float) {
        compose.onNode(isRoot()).performTouchInput { click(Offset(x, y)) }
        compose.waitForIdle()
    }
}
