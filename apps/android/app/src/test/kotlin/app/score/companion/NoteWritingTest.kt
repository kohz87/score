package app.score.companion

import android.os.Looper
import android.view.KeyEvent
import android.view.inputmethod.InputConnection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import app.score.companion.core.note.Kind
import app.score.companion.core.note.NO_WIDTH
import app.score.companion.core.note.Without
import app.score.companion.core.note.marksOf
import java.time.Duration
import kotlin.random.Random
import kotlin.time.Duration.Companion.seconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/** Writing on a note's page: the keyboard, presses, and what TalkBack is told. */
class NoteWritingTest : OnANote() {
    /** What any keyboard believes: the text, the word being composed and the caret. */
    private class Belief(var text: String, var at: Int) {
        var from = -1
        var to = -1
        fun put(words: String, isComposing: Boolean) {
            val start = if (from >= 0) from else at
            text = text.replaceRange(start, if (from >= 0) to else at, words)
            at = start + words.length
            if (isComposing && words.isNotEmpty()) { from = start; to = at } else { from = -1; to = -1 }
        }
    }

    @Test
    fun `no letter is lost or doubled while the look changes under the word that is composed`() {
        val starts = listOf("Plain  text", "**bold** and", "- [ ] a ", "## Head", "see [[Note]] x", "*a* *b*", "`code`", "> said ", "1. one ", "😀 世界 مرحبا", "**a** [w](https://e.org) ")
        val words = listOf("word", "**bold**", "[[Link]]", "*thin*", "`c`", "~~no~~", "手机", "سلام", "😀", "don't", "- [ ]", "#", "_a_")
        val random = Random(20261227)
        open(starts.joinToString("\n"))
        repeat(220) { round ->
            // Each round at another place, never inside a drawn mark.
            now { field(0).let { f -> val all = f.text.toString(); val line = marksOf(all).lines.random(random); f.edit { selection = TextRange(random.nextInt(line.words, line.to + 1).let { if (it < all.length && all[it].isLowSurrogate()) it + 1 else it }) } } }
            if (note.writing == null) { go(0) { 7 } }
            compose.waitForIdle()
            val keys = keyboard()
            val belief = now { Belief(field.text.toString(), field.selection.start) }
            fun check(what: String) {
                compose.waitForIdle()
                if (note.writing == null) throw AssertionError("Round $round after $what nobody writes any more: ${note.laid}, ${note.go}, ${pressed.all.takeLast(3)}")
                val (text, at) = now { field.text.toString() to field.selection.start }
                assertEquals("Round $round after $what ", belief.text, text)
                assertEquals("Round $round after $what: the caret", belief.at, at)
                val seen = now { keys.getTextBeforeCursor(10_000, 0).toString() + keys.getTextAfterCursor(10_000, 0) }
                assertEquals("Round $round after $what: what the keyboard reads", now { shown(text) }, seen)
                assertEquals("Round $round after $what: the note", belief.text, now { note.laid.text })
            }
            repeat(random.nextInt(1, 4)) {
                val word = words.random(random)
                when (random.nextInt(5)) {
                    0 -> { now { keys.commitText(word, 1) }; belief.put(word, false); check("commit $word") }
                    1 -> { val c = belief.at; if (c > 0 && belief.text[c - 1].isLetterOrDigit()) {
                        // Autocorrect: goes back to the word before the caret and puts another there.
                        var from = c; while (from > 0 && belief.text[from - 1].isLetterOrDigit()) from--
                        now { seenPlaces().let { keys.setComposingRegion(it.inShown(from), it.inShown(c)) } }; belief.from = from; belief.to = c
                        now { keys.commitText(word, 1) }; belief.put(word, false); check("corrected to $word") } }
                    2 -> { val c = belief.at; if (c > 1 && belief.text[c - 1].isLetterOrDigit() && belief.text[c - 2].isLetterOrDigit()) {
                        now { keys.deleteSurroundingText(1, 0) }; belief.text = belief.text.removeRange(c - 1, c); belief.at--; check("deleted") } }
                    else -> {
                        // Two brackets, sign by sign, open the sheet for a link; that has a test of its own.
                        if ("[[" in word) return@repeat
                        for (end in 1..word.length) if (end == word.length || !word[end].isLowSurrogate()) { now { keys.setComposingText(word.take(end), 1) }; belief.put(word.take(end), true); check("composed ${word.take(end)}") }
                        if (random.nextBoolean()) now { keys.finishComposingText() } else now { keys.commitText(word + " ", 1) }.also { belief.put("$word ", false) }
                        belief.from = -1; belief.to = -1
                        check("ended $word")
                    }
                }
            }
        }
    }

    /** A keyboard reads and counts what is shown. */
    private fun hiddenNow() = field.selection.let { marksOf(field.text.toString()).hiddenNow(it.min, it.max) }
    private fun seenPlaces() = Without(hiddenNow())
    private fun shown(text: String) = StringBuilder(text).apply { for (h in hiddenNow().asReversed()) replace(h.from, h.to, if (h.isDrawn) "\n" else "") }.toString()

    @Test
    fun `Backspace behind a box or a dot takes the mark, and then joins the lines`() {
        val keys = write("one\n- [ ] ¦two")
        now { keys.deleteSurroundingText(1, 0) }
        compose.waitForIdle()
        assertEquals("one\n¦two", marked())
        now { keyboard0().deleteSurroundingText(1, 0) }
        compose.waitForIdle()
        assertEquals("one¦two", marked())
        now { for (words in listOf("a first line\n", "- ")) keyboard0().commitText(words, 1) }
        compose.waitForIdle()
        assertEquals("After a drawn mark a sentence begins", "\n", now { keyboard0().getTextBeforeCursor(1, 0).toString() })
    }

    @Test
    fun `what is copied is the Markdown`() {
        val keys = write("a **bold** word\n\n- [ ] ¦two")
        now { keys.performContextMenuAction(android.R.id.selectAll); keys.performContextMenuAction(android.R.id.copy) }
        compose.waitForIdle()
        val clip = compose.activity.getSystemService(android.content.ClipboardManager::class.java).primaryClip
        assertEquals("a **bold** word\n\n- [ ] two", clip?.getItemAt(0)?.text?.toString())
        now { keyboard0().performContextMenuAction(android.R.id.cut) }
        compose.waitForIdle()
        assertEquals("", note.laid.text)
        now { keyboard0().performContextMenuAction(android.R.id.paste) }
        compose.waitForIdle()
        assertEquals("a **bold** word\n\n- [ ] two", note.laid.text)
    }

    private fun field(n: Int) = note.field(note.laid.ids[n])

    @Test
    fun `Enter goes on with a list and ends it, as a sign and as a key`() {
        for (asKey in listOf(false, true)) {
            val keys = if (asKey) again("- [x] one¦") else write("- [x] one¦")
            fun enter() { now { if (asKey) { keys.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER)); keys.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER)) } else keys.commitText("\n", 1) }; compose.waitForIdle() }
            now { keys.setComposingText(" more", 1) }
            // As keyboards do: a sign put while a word is composed would take the word's place.
            now { keys.finishComposingText() }
            enter()
            assertEquals("- [x] one more\n- [ ] ¦", marked())
            now { keyboardless(keys, "two") }
            enter(); enter()
            assertEquals("- [x] one more\n- [ ] two\n¦", marked())
            assertEquals("- [x] one more\n- [ ] two\n", note.laid.text)
        }
    }

    private fun keyboardless(keys: InputConnection, words: String) { keys.setComposingText(words, 1); keys.finishComposingText() }

    /** Another note on the same page would need another activity; the text is changed instead. */
    private fun again(marked: String): InputConnection {
        now { field.edit { replace(0, length, marked.replace("¦", "")); selection = TextRange(marked.indexOf('¦')) } }
        compose.waitForIdle()
        return keyboard()
    }

    private val table = "Above\n\n| a | b |\n| --- | --- |\n| c | d |\n"

    @Test
    fun `Backspace under a table goes into it and deletes nothing`() {
        val keys = write("$table¦below")
        now { keys.deleteSurroundingText(1, 0) }
        compose.waitForIdle()
        assertEquals(table + "below", note.laid.text)
        assertEquals(1 to 1, note.cell)
        now { keyboard().commitText("!", 1) }
        compose.waitForIdle()
        assertEquals(table.replace("| d |", "| d! |") + "below", note.laid.text)
    }

    @Test
    fun `Backspace as a key under a table, and Delete above it, delete nothing`() {
        write("$table¦below")
        val view = now { editor()!! }
        now { view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)) }
        compose.waitForIdle()
        assertEquals(1 to 1, note.cell)
        go(0) { 6 }
        assertEquals("Above\n¦", marked())
        now { keyboard().deleteSurroundingText(0, 1) }
        compose.waitForIdle()
        assertEquals(0 to 0, note.cell)
        assertEquals(table + "below", note.laid.text)
    }

    @Test
    fun `undo goes over fields and tables back to the first text`() {
        val keys = write("One¦\n\n$table")
        for (word in listOf(" two", " three")) { pressed.here.time += 5.seconds; now { keys.commitText(word, 1) }; compose.waitForIdle() }
        compose.onNodeWithContentDescription("Checkbox").performClick()
        compose.onNodeWithContentDescription("Bold").performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue(note.laid.text, note.laid.text.startsWith("- [ ] One two three****\n"))
        compose.onNodeWithContentDescription("Table").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(2, note.laid.pieces.count { it.kind == Kind.TABLE })
        now { keyboard().commitText("Plan", 1) }
        compose.waitForIdle()
        assertTrue(note.laid.text, "| Plan |  |" in note.laid.text)
        compose.onNodeWithContentDescription("Add a row").performScrollTo().performClick()
        compose.waitForIdle()
        repeat(12) { compose.onNodeWithContentDescription("Undo").performScrollTo().performClick(); compose.waitForIdle() }
        assertEquals("One\n\n$table", note.laid.text)
        now { for ((n, id) in note.laid.ids.withIndex()) if (note.laid.pieces[n].kind == Kind.STRETCH) assertEquals(note.textOf(id), note.field(id).text.toString()) }
    }

    @Test
    fun `a press puts the caret where it lands, with hidden marks, emoji, Arabic and Chinese`() = lands(1f)

    @Test
    fun `a press puts the caret where it lands with the largest letters`() = lands(2f)

    private fun lands(letters: Float) {
        val text = "## The **first** 😀 line\n- [ ] 世界 *你好* and more words so that it goes over the end of its line\nمرحبا **بالعالم** هنا\n- a [[Note|name]] b\nlast `code` 👩‍👩‍👧 x"
        open(text, letters)
        val hidden = marksOf(text).hiddenNow()
        var tried = 0
        val shownLength = Without(hidden).inShown(text.length)
        for (at in 0..shownLength) {
            compose.onAllNodesWithContentDescription("Done").fetchSemanticsNodes().let { if (it.isNotEmpty()) compose.onNodeWithContentDescription("Done").performClick() }
            compose.waitForIdle()
            val all = mutableListOf<TextLayoutResult>()
            val node = compose.onNodeWithContentDescription("Text of the note")
            now { node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(all) }
            val laid = all.single()
            assertEquals(shownLength, laid.layoutInput.text.length)
            // At the start of an Arabic line the caret stands on the very edge, where no finger lands.
            val spot = laid.getCursorRect(at).center.let { it.copy(x = it.x.coerceAtMost(laid.size.width - 1f)) }
            fun isMark(shown: Int) = hidden.any { it.isDrawn && Without(hidden).inShown(it.from) == shown }
            // Not over the end of a paragraph of the layout, and never before a drawn mark.
            val expected = laid.getOffsetForPosition(spot).let { if (it == at + 1 && laid.layoutInput.text[at] == NO_WIDTH && !isMark(at)) at else it }.let { if (isMark(it)) it + 1 else it }
            val link = marksOf(text).styled.any { it.target != null && at in Without(hidden).inShown(it.from)..Without(hidden).inShown(it.to) }
            if (link) continue
            node.performTouchInput { click(spot) }
            compose.waitForIdle()
            val caret = now { note.field(note.laid.ids[0]).selection }
            assertTrue(caret.collapsed)
            assertEquals("at $at ${laid.layoutInput.text.text.take(at).takeLast(8)}, letters $letters", expected, Without(hidden).inShown(caret.start))
            val line = marksOf(text).lines.first { caret.start <= it.to }
            assertTrue(!line.isWhole || caret.start >= line.words)
            tried++
            compose.mainClock.advanceTimeBy(1_000)
        }
        assertTrue("$tried", tried > 100)
    }

    @Test
    fun `TalkBack hears headings, boxes with their state, and which cell it is`() {
        open(MADE_UP_NOTE)
        compose.onNode(isHeading() and hasContentDescription("Before we move")).assertExists()
        compose.onNode(isToggleable() and hasContentDescription("Ask what a backup costs")).assertIsOn()
        val box = compose.onNode(isToggleable() and hasContentDescription("Check if Tokyo is near enough"))
        box.fetchSemanticsNode().run {
            assertEquals(ToggleableState.Off, config[SemanticsProperties.ToggleableState])
            assertTrue("$touchBoundsInRoot", touchBoundsInRoot.width >= 48 * 2.75f - 1 && touchBoundsInRoot.height >= 48 * 2.75f - 1)
        }
        box.performClick()
        compose.waitForIdle()
        assertTrue("- [x] Check if Tokyo" in note.laid.text)
        assertNull("Ticking opens no keyboard", note.writing)
        val cell = compose.onNodeWithContentDescription("Row 2, column 3").fetchSemanticsNode()
        assertEquals("2 GB", cell.config.getOrNull(SemanticsProperties.EditableText)?.text)
        compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading) and hasContentDescription("Before we move")).performClick()
    }

    @Test
    fun `every letter is in Score a second after the last one, and on the phone before that`() {
        val keys = write("One¦\n\n$table")
        now { keys.setComposingText(" two", 1) }
        compose.waitForIdle()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(350))
        assertEquals("One two\n\n$table", now { pressed.here.phone.drafts.all.value.single().now.text })
        assertEquals("One\n\n$table", inScore)
        pass(2)
        assertEquals("One two\n\n$table", inScore)
        assertEquals("The word that is composed stays with the keyboard", " two".length, now { val f = field; f.composition!!.length })
        assertEquals(emptyList<Any>(), now { pressed.here.phone.drafts.all.value })
    }

    @Test
    fun `what somebody else writes comes in under the caret, and never under a word that is composed`() {
        val keys = write("One\n\nmine¦\n")
        now { keys.setComposingText(" is", 1) }
        compose.waitForIdle()
        now { pressed.here.score.note(PATH).put("One and more\n\nmine\n"); pressed.notes.moved(PATH) }
        compose.waitForIdle()
        assertEquals("One\n\nmine is\n", note.laid.text)
        now { keys.finishComposingText() }
        pass(3)
        assertEquals("One and more\n\nmine is¦\n", marked())
        assertEquals("One and more\n\nmine is\n", inScore)
        assertTrue("${pressed.all}", "say This note was changed elsewhere too. Both are in it." in pressed.all)
    }

    @Test
    fun `two brackets open the sheet for a link, and its note takes their place`() {
        val keys = write("See ¦ for more")
        pressed.here.score.notes["Home/House rules.md"] = pressed.here.score.Kept("")
        now { pressed.notes.list(true) }
        for (sign in listOf("[", "[")) { now { keyboard0().commitText(sign, 1) }; compose.waitForIdle() }
        assertEquals("See [[ for more", note.laid.text)
        compose.onNodeWithText("House rules").performClick()
        compose.waitForIdle()
        assertEquals("See [[House rules]]¦ for more", marked())
    }

    @Test
    fun `the title is changed on its own, and Score hears of it when it is finished`() {
        write("Text¦")
        compose.onNodeWithContentDescription("Title").performTextReplacement("Another name")
        pass(3)
        assertTrue(PATH in pressed.here.score.notes)
        compose.onNodeWithContentDescription("Title").performTextInput("!")
        compose.onNodeWithContentDescription("Title").performTextInput("\n")
        pass(3)
        assertEquals("Text", pressed.here.score.note("Inbox/Another name!.md").text)
        assertEquals("Enter goes on to the text", "Text¦", marked())
    }

    @Test
    fun `a picture goes with a second press of Backspace, or by its own button`() {
        open("One\n\n${MadeUpScore.SIGN}\n\nTwo", pictures = mapOf(5 to MadeUpScore.Picture("Harbour", "image/jpeg", madeUpPicture())))
        go(note.laid.ids.lastIndex) { 1 }
        repeat(2) { now { keyboard0().deleteSurroundingText(1, 0) }; compose.waitForIdle() }
        assertNotNull(note.chosen)
        assertEquals(1, note.laid.note.pictures.size)
        compose.onNodeWithText("Remove").performClick()
        pass(3)
        assertEquals(emptyMap<Int, Any>(), pressed.here.score.note(PATH).pictures)
        compose.onNodeWithContentDescription("Undo").performClick()
        pass(3)
        assertEquals("One\n\n(picture)\n\nTwo", pressed.here.score.note(PATH).told.replace(Regex("\n+"), "\n\n"))
    }
}
