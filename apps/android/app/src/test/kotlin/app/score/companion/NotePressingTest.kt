package app.score.companion

import android.content.ClipDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputContentInfo
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import app.score.companion.ui.Everything
import app.score.companion.ui.ScoreLook
import app.score.companion.model.Stage
import java.time.Duration
import kotlin.time.Duration.Companion.seconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Knowledge by the finger, from You to a note and back. Under it is the real model over a made-up Score. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class NotePressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val score get() = pressed.here.score

    private fun begin() {
        compose.setContent { ScoreLook(false) { Everything(Stage.Inside, MadeUpYou.inside, pressed, MadeUp.now) } }
        compose.onNode(hasText("You") and isSelectable()).performClick()
        compose.waitForIdle()
    }
    private fun knowledge() { begin(); press("Knowledge") }
    private fun note() { knowledge(); press("Projects"); press("New hosting plan"); title("New hosting plan") }
    private fun back() { compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }; compose.waitForIdle() }
    private fun press(words: String) = compose.onNode(hasText(words, substring = true) and hasClickAction()).performClick().also { compose.waitForIdle() }
    private fun sign(name: String) = compose.onNodeWithContentDescription(name).performClick().also { compose.waitForIdle() }
    private fun title(words: String) = compose.onNode((hasText(words) or hasContentDescription(words)) and isHeading()).assertExists()
    private fun reach(words: String) = compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(words, substring = true))
    private fun pass(seconds: Int) = repeat(seconds) { pressed.here.time += 1.seconds; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1)); compose.waitForIdle() }
    private fun textView(view: View): View? = if (view.onCheckIsTextEditor()) view else (view as? ViewGroup)?.run { (0 until childCount).firstNotNullOfOrNull { textView(getChildAt(it)) } }

    @Test
    fun `a folder opens, a note opens, its links lead on, and Back leads to the list`() {
        note()
        reach("The date is in")
        // The link itself is pressed in the text; NoteWritingTest shows that. Here "Linked from" leads on.
        reach("Linked from")
        press("The move to the new server")
        compose.onNodeWithContentDescription("Title").assertExists()
        assertEquals("Projects/Release 2.4.md", pressed.shown?.page?.about)
        back()
        title("Knowledge")
        press("Release 2.4")
        back()
        back()
        title("You")
    }

    @Test
    fun `a tag shows its notes, and words find those that have them`() {
        knowledge()
        press("#hosting")
        compose.onNodeWithText("1 note").assertExists()
        press("#hosting")
        compose.onNodeWithContentDescription("Search notes and tags").performTextInput("harbour")
        pass(2)
        press("Ideas for the start page")
        back()
        compose.onNodeWithText("harbour").assertExists()
    }

    @Test
    fun `moved and tagged by More, then deleted, with Undo on the list and the page of what was deleted`() {
        note()
        press("More")
        press("Move to another folder")
        press("Inbox")
        pass(1)
        assertTrue("Inbox/New hosting plan.md" in score.notes)
        press("More")
        press("Add a tag")
        compose.onNodeWithContentDescription("Name of the tag").performTextInput("#two words")
        press("Add")
        pass(1)
        assertTrue("two-words" in score.note("Inbox/New hosting plan.md").tags)
        press("More")
        press("Delete")
        pass(1)
        assertTrue("Inbox/New hosting plan.md" !in score.notes)
        title("Knowledge")
        press("Undo")
        pass(1)
        assertTrue("Inbox/New hosting plan.md" in score.notes)
    }

    @Test
    fun `Find makes a note of a name that isn't there, and it opens to be written on`() {
        note()
        press("Find")
        compose.onNodeWithContentDescription("Find or create a note").performTextInput("Lamps")
        press("Create “Lamps”")
        pass(2)
        assertTrue("${score.notes.keys}", "Inbox/Lamps.md" in score.notes)
        compose.onNodeWithContentDescription("Text of the note").performTextInput("Three of them")
        pass(3)
        assertEquals("Three of them", score.note("Inbox/Lamps.md").text)
    }

    @Test
    fun `an older version is looked at and made the note again`() {
        note()
        val first = score.note("Projects/New hosting plan.md").text
        score.note("Projects/New hosting plan.md").put("Other words", "builder")
        press("More")
        press("Older versions")
        compose.onAllNodes(hasText("Made", substring = true))[0].performClick()
        compose.waitForIdle()
        press("Make this the note again")
        pass(1)
        assertEquals(first, score.note("Projects/New hosting plan.md").text)
    }

    @Test
    fun `what an agent remembers is corrected and forgotten from its page`() {
        begin()
        press("Agents")
        press("lead")
        compose.onNode(hasText("What it remembers", substring = true) and hasClickAction()).performScrollTo().performClick()
        title("What lead remembers")
        press("Correct")
        compose.onNodeWithContentDescription("Correct it").performTextReplacement("Answers may be long.")
        press("Save")
        pass(1)
        assertEquals("Answers may be long.", score.memory.getValue("lead")[0].text)
        press("Forget")
        compose.onNodeWithText("Undo").assertExists()
        pass(9)
        assertEquals(2, score.memory.getValue("lead").size)
    }

    @Test
    fun `an older Score is said on You and on the page`() {
        pressed.here.says = { MadeUpScore.refused(404, "not_found", "Couldn’t find that.") }
        begin()
        compose.onNodeWithText("This needs a newer Score").assertExists()
        press("Knowledge")
        compose.onNodeWithText("Your Score is older than this app", substring = true).assertExists()
        compose.onNodeWithText("Try again").assertExists()
    }

    @Test
    fun `a picture from the keyboard and one from the clipboard come to the note, and words stay words`() {
        note()
        sign("Write")
        val info = EditorInfo()
        val keys = compose.runOnIdle { textView(compose.activity.window.decorView)!!.onCreateInputConnection(info)!! }
        assertTrue("The keyboard is told: ${info.contentMimeTypes?.toList()}", info.contentMimeTypes.orEmpty().any { ClipDescription.compareMimeTypes("image/png", it) })
        val uri = Uri.parse("content://org.example.keyboard/1.png")
        compose.runOnIdle { keys.commitContent(InputContentInfo(uri, ClipDescription("", arrayOf("image/png"))), InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION, null) }
        compose.waitForIdle()
        assertTrue("${pressed.all}", "picture $uri" in pressed.all)
        val other = Uri.parse("content://org.example.gallery/2.jpg")
        val clips = compose.activity.getSystemService(ClipboardManager::class.java)
        compose.runOnIdle { clips.setPrimaryClip(ClipData(ClipDescription("", arrayOf("image/jpeg")), ClipData.Item(other))); keys.performContextMenuAction(android.R.id.paste) }
        compose.waitForIdle()
        assertTrue("${pressed.all}", "picture $other" in pressed.all)
        compose.runOnIdle { clips.setPrimaryClip(ClipData.newPlainText("", "pasted")); keys.performContextMenuAction(android.R.id.paste) }
        pass(3)
        assertTrue(score.note("Projects/New hosting plan.md").text.trimEnd().endsWith("pasted"))
    }

    @Test
    fun `the bar of a note that nobody writes on has the four ways, and Photo offers both sources`() {
        note()
        for (name in listOf("Files", "Find", "New", "More")) compose.onNode(hasText(name) and hasClickAction()).assertExists()
        sign("Write")
        compose.onNodeWithContentDescription("Photo").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Take a picture").assertExists()
        press("Photos")
        assertTrue("${pressed.all}", "photos for New hosting plan" in pressed.all)
    }
}
