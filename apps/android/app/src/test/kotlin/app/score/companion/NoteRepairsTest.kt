package app.score.companion

import android.content.ClipboardManager
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Parcel
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.test.platform.app.InstrumentationRegistry
import app.score.companion.files.forNote
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stand
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.Tab
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a review found on the pages of notes and memories, each as it happened. */
class NoteRepairsTest : OnANote() {
    private val sheets get() = compose.onAllNodesWithText("Keep both").fetchSemanticsNodes().size
    private fun back() { now { compose.activity.onBackPressedDispatcher.onBackPressed() }; compose.waitForIdle() }

    @Test
    fun `the sheet for both texts comes once, and a quiet line leads back to it`() {
        write("One word¦\n")
        now { pressed.here.score.note(PATH).put("One place\n", "builder"); keyboard0().commitText("s", 1) }
        pass(2)
        assertTrue(one.stand is Stand.Choose)
        assertEquals(1, sheets)
        back()
        repeat(3) {
            go(0) { 3 }
            type("s")
            pass(2)
            assertEquals("Put away it stays away", 0, sheets)
        }
        assertEquals("Onesss words\n", note.laid.text)
        compose.onNodeWithText("Choose").performClick()
        compose.waitForIdle()
        assertEquals(1, sheets)
        back()
        // Changed once more over there: still the same question.
        elsewhere("One other place\n")
        pass(1)
        assertEquals(0, sheets)
        compose.onNodeWithText("Choose").performClick()
        compose.onNodeWithText("Use mine").performClick()
        pass(2)
        assertEquals("Onesss words\n", inScore)
        // And this is a new one.
        now { pressed.here.score.note(PATH).put("One house\n", "builder") }
        go(0) { 6 }
        type("s")
        pass(2)
        assertEquals(1, sheets)
    }

    @Test
    fun `a press into the title alone renames nothing`() {
        val path = "Inbox/Plan #1: costs.md"
        pressed.here.score.notes[path] = pressed.here.score.Kept("Text")
        place(Page(PageKind.NOTE, path))
        compose.onNodeWithContentDescription("Title").performClick()
        compose.waitForIdle()
        now { pressed.notes.saving.find(path)!!.page!!.toEnd() }
        compose.waitForIdle()
        pass(3)
        assertTrue("${pressed.here.score.notes.keys}", path in pressed.here.score.notes)
        // Written and taken back again is no other name either.
        compose.onNodeWithContentDescription("Title").performTextInput("x")
        now { editor()!!.onCreateInputConnection(android.view.inputmethod.EditorInfo())!!.deleteSurroundingText(1, 0) }
        now { pressed.notes.saving.find(path)!!.page!!.toEnd() }
        pass(3)
        assertTrue("${pressed.here.score.notes.keys}", path in pressed.here.score.notes)
    }

    @Test
    fun `two memories with the same words stand there both, each with its own Undo`() {
        repeat(2) { pressed.here.score.fact("lead", "Same words", "Learned") }
        place(Page(PageKind.MEMORY, "lead"))
        compose.onNode(hasScrollToIndexAction()).performTouchInput { swipeUp() }
        compose.waitForIdle()
        assertEquals(2, compose.onAllNodesWithText("Same words").fetchSemanticsNodes().size)
        val own = pressed.notes.remembered
        now { own.linesOf("lead").filter { it.fact.text == "Same words" }.forEach { own.forget("lead", it) } }
        compose.waitForIdle()
        assertEquals(2, compose.onAllNodesWithText("Undo").fetchSemanticsNodes().size)
        compose.onAllNodesWithText("Undo")[0].performClick()
        pass(10)
        assertEquals("One is to stay, and Score knows them only together", 2, pressed.here.score.memory["lead"]!!.count { it.text == "Same words" })
    }

    @Test
    fun `everything selected and cut in one breath is all on the clipboard`() {
        val keys = write("first **bold** line\nsecond¦ line")
        now { field.edit { selection = TextRange(0, 5) } }
        compose.waitForIdle()
        now { keys.performContextMenuAction(android.R.id.selectAll); keys.performContextMenuAction(android.R.id.cut) }
        compose.waitForIdle()
        assertEquals("first **bold** line\nsecond line", compose.activity.getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.text?.toString())
        assertEquals("", note.laid.text)
    }

    private fun shot(side: Int) = forNote("p") { ByteArrayOutputStream().also { Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray() }

    @Test
    fun `pictures chosen together come in their order, while one writes and after it`() {
        for (isWriting in listOf(true, false)) {
            if (isWriting) write("Words¦\n") else {
                now { note.laid.ids.filter { note.picturesOf(it).isNotEmpty() }.forEach(note::removePicture) }
                go(0) { 5 }
                now { note.leave(note.writing!!) }
            }
            now { pressed.notes.put(one, listOf(shot(40), shot(400), shot(1200))) }
            compose.waitForIdle()
            val sizes = note.laid.note.pictures.map { it.picture.bytes }
            assertEquals(3, sizes.size)
            assertEquals("Writing: $isWriting", sizes.sorted(), sizes)
        }
    }

    @Test
    fun `a word that rests at the caret doesn’t keep the other’s words out, nor is Score asked each second`() {
        val keys = write("First\n\nSecond¦\n")
        now { keys.setComposingText("wor", 1) }
        val before = pressed.here.asked.size
        now { pressed.here.score.note(PATH).put("New first\n\nSecond\n", "builder"); pressed.notes.moved(PATH) }
        pass(2)
        assertTrue("The word is the keyboard's", "New" !in note.laid.text)
        pass(4)
        assertEquals("New first\n\nSecondwor\n", note.laid.text)
        assertEquals(note.laid.text, inScore)
        assertTrue("${pressed.here.asked.drop(before)}", pressed.here.asked.drop(before).count { it == "GET /notes/one" } <= 3)
    }

    @Test
    fun `a correction that is being written isn’t in what Android keeps of the page`() {
        place(Page(PageKind.MEMORY, "lead"))
        compose.onAllNodesWithText("Correct")[0].performClick()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction() and hasText("Answers", substring = true)).performTextInput("Zebra")
        compose.waitForIdle()
        assertTrue(compose.onAllNodesWithText("Zebra", substring = true).fetchSemanticsNodes().isNotEmpty())
        val bytes = now { Bundle().also { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(compose.activity, it) }.let { Parcel.obtain().run { writeBundle(it); marshall() } } }
        for (code in listOf(Charsets.UTF_16LE, Charsets.UTF_8)) assertFalse(String(bytes, Charsets.ISO_8859_1).contains(String("Zebra".toByteArray(code), Charsets.ISO_8859_1)))
    }

    @Test
    fun `a press goes to the box of its own line, up to the line’s edge`() {
        open("- [ ] One\n- [ ] Two\n- [ ] Three")
        val boxes = compose.onAllNodes(isToggleable())
        val high = boxes[1].fetchSemanticsNode().size.height
        for (y in listOf(1f, high - 1f)) { boxes[1].performTouchInput { click(Offset(20f, y)) }; compose.waitForIdle() }
        assertEquals("- [ ] One\n- [ ] Two\n- [ ] Three", note.laid.text)
        boxes[1].performTouchInput { click(Offset(20f, 1f)) }
        compose.waitForIdle()
        assertEquals("- [ ] One\n- [x] Two\n- [ ] Three", note.laid.text)
    }

    @Test
    fun `words beside a picture say where they are changed`() {
        open("Look ${MadeUpScore.SIGN} here\n", pictures = mapOf(5 to MadeUpScore.Picture("A lamp", "image/jpeg", madeUpPicture())))
        compose.onNodeWithContentDescription("A lamp", substring = true).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Words beside a picture are changed on the web.").assertExists()
    }

    private fun laid(): TextLayoutResult {
        val all = mutableListOf<TextLayoutResult>()
        now { compose.onAllNodesWithContentDescription("Text of the note")[0].fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(all) }
        return all.single()
    }

    @Test
    fun `Arabic lines begin on the right, and so do their boxes`() {
        val words = "هذا نص طويل جدا يملأ السطر كله ويستمر في السطر التالي حتى نرى أين يقف المربع من الكلمات"
        open("- [ ] $words\n- [ ] And one that begins on the left\n\n$words.")
        val laid = laid()
        assertEquals(ResolvedTextDirection.Rtl, laid.getParagraphDirection(1))
        assertEquals(ResolvedTextDirection.Ltr, laid.getParagraphDirection(laid.layoutInput.text.indexOf("And one")))
        assertEquals(ResolvedTextDirection.Rtl, laid.getParagraphDirection(laid.layoutInput.text.length - 1))
        val text = compose.onNodeWithContentDescription("Text of the note").fetchSemanticsNode().boundsInRoot
        val boxes = compose.onAllNodes(isToggleable()).fetchSemanticsNodes().map { it.boundsInRoot }
        assertEquals("As far out on the right as the other on the left", text.left - boxes[1].left, boxes[0].right - text.right, 1f)
        val words0 = laid.layoutInput.text.indexOf(words).let(laid::getBoundingBox)
        assertTrue("Clear of the words: $words0 $boxes $text", words0.right <= boxes[0].right - text.left - 13 * compose.density.density - 20 * compose.density.density)
        assertEquals("On the left", text.left, boxes[1].left, 60f)
    }

    @Test
    fun `a note says when the phone can’t store what is written on it`() {
        pressed.here.score.notes[PATH] = pressed.here.score.Kept("Text")
        compose.setContent { ScoreLook(false) { Places(MadeUpYou.inside.copy(cantReadNotes = true), pressed, MadeUp.now, remember { Nav(Tab.YOU, page = Page(PageKind.NOTE, PATH)) }) } }
        compose.waitForIdle()
        compose.onNodeWithText("This phone can’t store what you write now", substring = true).assertExists()
    }
}
