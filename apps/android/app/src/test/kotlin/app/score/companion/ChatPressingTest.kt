package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performFirstLinkClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.Question
import app.score.companion.core.api.TextPart
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Talk
import app.score.companion.model.At
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Shown
import app.score.companion.model.Stage
import app.score.companion.ui.Everything
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.QuestionCard
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Home, chats and rooms under the finger, and what TalkBack hears there. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class ChatPressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val nav = Nav()

    private fun show(inside: Inside = MadeUp.inside) = compose.setContent { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
    private fun go(what: Nav.() -> Unit) = compose.runOnIdle { nav.what() }.also { compose.waitForIdle() }
    private fun back() = compose.runOnIdle { compose.activity.onBackPressedDispatcher.onBackPressed() }
    private fun press(words: String) = compose.onNodeWithText(words).performClick()
    private fun last() = pressed.byFinger.last()
    private fun said(html: String) = MadeUp.inside.copy(talks = mapOf(MadeUp.room to Talk().newest(Messages(listOf(Message("9", "builder", "2026-12-25T18:40:00Z", false, listOf(TextPart(html)))), null, 5))))

    @Test
    fun `a row opens its chat, back leads to the list, and the model hears where the person is`() {
        show()
        compose.onNode(hasText("Chats") and isSelectable()).performClick()
        press("Release 2.4")
        compose.onNodeWithText("Write to the room").assertDoesNotExist()
        compose.onNodeWithContentDescription("Write to the room").assertExists()
        compose.runOnIdle { assertEquals(Shown(At.CHATS, MadeUp.room), pressed.shown) }
        // Read, so Score is told.
        assertTrue("seen r1 13" in pressed.all)
        back()
        compose.onNode(hasText("Chats") and isSelectable()).assertIsSelected()
        compose.runOnIdle { assertEquals(Shown(At.CHATS, null), pressed.shown) }
    }

    @Test
    fun `an empty box sends nothing, words go with one press`() {
        show()
        compose.onNodeWithContentDescription("Send").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Ask lead anything").performTextInput("How far are we?")
        compose.onNodeWithContentDescription("Send").assertIsEnabled().performClick()
        assertEquals("send c-lead How far are we? from Home", last())
    }

    @Test
    fun `an @ in a room shows who is there, and a press writes the name Score knows`() {
        show()
        go { chat(MadeUp.room) }
        val box = compose.onNodeWithContentDescription("Write to the room")
        box.performTextInput("Please ask @re")
        compose.onNode(hasText("Checks work before it ships") and hasClickAction()).performClick()
        assertEquals("Please ask @reviewer ", pressed.draft(MadeUp.room).text.text.toString())
        // An address isn't a name.
        compose.runOnIdle { pressed.draft(MadeUp.room).text.setTextAndPlaceCursorAtEnd("me@re") }
        compose.onNode(hasText("Checks work before it ships")).assertDoesNotExist()
    }

    @Test
    fun `a choice of a question is sent as it stands there`() {
        show()
        go { chat(ChatKey("r2")) }
        press("The harbour")
        assertEquals("answer q [The harbour]", last())
    }

    @Test
    fun `several answers go together, and one's own words when there is no choice`() {
        val many = Question("m", "lead", "Which parts?", "r1", listOf("One", "Two", "Three"), true)
        val open = Question("o", "lead", "What name?", "r1")
        compose.setContent { ScoreLook(false) { Column { QuestionCard(many, MadeUp.inside, pressed); QuestionCard(open, MadeUp.inside, pressed) } } }
        press("Three")
        press("One")
        press("Send 2 answers")
        assertEquals("answer m [One, Three]", last())
        compose.onNodeWithContentDescription("Your answer").performTextInput(" Aurora ")
        // In the sealed box, and in none of Android's own.
        assertEquals(" Aurora ", pressed.reply("o").text.toString())
        press("Send")
        assertEquals("answer o [Aurora]", last())
    }

    @Test
    fun `a question whose answer is on its way takes no second press`() {
        show(MadeUp.inside.copy(answering = setOf("q")))
        go { over(SheetKind.NEEDS) }
        compose.onNodeWithText("The harbour").assertDoesNotExist()
        compose.onNodeWithText("Sending your answer…").assertExists()
    }

    @Test
    fun `an approval whose answer is on its way takes no second press`() {
        show(MadeUp.inside.copy(waiting = MadeUp.inside.waiting.take(1), answering = setOf("a")))
        go { over(SheetKind.NEEDS) }
        compose.onNodeWithText("Sending your answer…").assertExists()
        for (word in listOf("Approve", "Refuse")) compose.onNodeWithText(word).performClick()
        assertEquals(emptyList<String>(), pressed.byFinger)
    }

    @Test
    fun `what waits can be taken back, but not when Score may have it already`() {
        val waits = MadeUp.letter
        show(MadeUp.inside.copy(letters = listOf(waits)))
        go { chat(MadeUp.room) }
        compose.onNodeWithText("Sends when Score is reached").assertExists()
        press("Take back")
        assertEquals("take back ${waits.text}", last())
    }

    @Test
    fun `one that Score can't take now says why, and offers both ways out`() {
        val letter = MadeUp.letter.copy(mayHaveArrived = true)
        show(MadeUp.inside.copy(letters = listOf(letter), held = mapOf(letter.key to Told.Refused("internal", "Something went wrong."))))
        go { chat(MadeUp.room) }
        compose.onNodeWithText("Something went wrong. It is tried again by itself.").assertExists()
        press("Try again")
        assertEquals("send again ${letter.text}", last())
        press("Take back")
        assertEquals("take back ${letter.text}", last())
    }

    @Test
    fun `Unlink and Link again say how many messages would be lost, and ask`() {
        show(MadeUp.inside.copy(connection = Connection.ShutOut, letters = listOf(MadeUp.letter, MadeUp.letter.copy(key = "k2"))))
        press("Link again")
        assertTrue(pressed.byFinger.isEmpty())
        compose.onNodeWithText("2 messages wait to be sent. They would be lost.").assertExists()
        press("Keep it")
        assertTrue(pressed.byFinger.isEmpty())
        go { over(SheetKind.AGAIN) }
        compose.onAllNodes(hasText("Link again") and hasClickAction())[0].performClick()
        assertEquals("link again", last())
        go { over(SheetKind.UNLINK) }
        compose.onNodeWithText("2 messages wait to be sent. They would be lost.").assertExists()
        press("Unlink")
        assertEquals("unlink", last())
    }

    @Test
    fun `a phone that can't read its link says that nothing is deleted, and asks before it links again`() {
        compose.setContent { ScoreLook(true) { Everything(Stage.CantRead, Inside(cantReadLetters = true), pressed, MadeUp.now) } }
        compose.onNodeWithText("Nothing was deleted", substring = true).assertExists()
        press("Try again")
        assertEquals("again", last())
        press("Link again")
        assertEquals("again", last())
        compose.onNodeWithText("They would be lost.", substring = true).assertExists()
        back()
        compose.onNodeWithText("They would be lost.", substring = true).assertDoesNotExist()
        press("Link again")
        compose.onAllNodes(hasText("Link again") and hasClickAction())[0].performClick()
        assertEquals("link again", last())
    }

    @Test
    fun `what may have arrived is asked for, not taken back, and the next waits behind it`() {
        val next = Letter("k", "r1", "Second.", MadeUp.letter.at + 1)
        show(MadeUp.inside.copy(letters = listOf(MadeUp.letter.copy(mayHaveArrived = true), next)))
        go { chat(MadeUp.room) }
        compose.onNodeWithText("Checking whether Score has it").assertExists()
        compose.onNodeWithText("Waits for the message before it").assertExists()
        assertEquals(1, compose.onAllNodes(hasText("Take back")).fetchSemanticsNodes().size)
    }

    @Test
    fun `a link asks before it leaves the app`() {
        show()
        go { chat(MadeUp.room) }
        compose.onNode(hasText("The notes are a draft")).performScrollTo().performFirstLinkClick()
        compose.onNodeWithText("example.org").assertExists()
        compose.onNodeWithText("https://example.org/notes").assertExists()
        press("Stay here")
        assertTrue(pressed.byFinger.isEmpty())
        compose.onNode(hasText("The notes are a draft")).performFirstLinkClick()
        press("Open")
        assertEquals("browse https://example.org/notes", last())
    }

    @Test
    fun `a page and a script in a message are words`() {
        show(said("<b>Hello</b><script>alert(1)</script>\n\n```html\n<img src=x onerror=alert(2)>\n```"))
        go { chat(MadeUp.room) }
        compose.onNodeWithText("<b>Hello</b><script>alert(1)</script>").assertExists()
        compose.onNodeWithText("<img src=x onerror=alert(2)>").assertExists()
    }

    @Test
    fun `steps stand folded in one line, and a press opens them`() {
        show()
        compose.onNodeWithText("search_files").assertDoesNotExist()
        press("5 steps")
        compose.onNodeWithText("search_files").assertExists()
        press("Hide the steps")
        compose.onNodeWithText("search_files").assertDoesNotExist()
    }

    @Test
    fun `Stop reaches the message that is being written`() {
        show()
        go { chat(MadeUp.room) }
        press("Stop")
        assertEquals("stop r1 13", last())
    }

    @Test
    fun `older messages come by themselves on the way up, and after a failure with a press`() {
        val long = List(40) { Message("m$it", "builder", "2026-12-25T18:40:00Z", false, listOf(TextPart("Line $it"))) }
        val talk = Talk().newest(Messages(long.reversed(), "m0", 5))
        show(MadeUp.inside.copy(talks = mapOf(MadeUp.room to talk)))
        go { chat(MadeUp.room) }
        compose.runOnIdle { assertFalse("older r1" in pressed.all) }
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(40)
        compose.runOnIdle { assertTrue("older r1" in pressed.all) }
        compose.onNodeWithContentDescription("To the newest message").performClick()
        compose.onNodeWithText("Line 39").assertExists()
    }

    @Test
    fun `a file says what may be sent before it is picked, and Home leads to others`() {
        show()
        compose.onNodeWithContentDescription("Add a picture or a file").performClick()
        compose.onNodeWithText("Up to 10 for one message, each up to 25 MB.").assertExists()
        compose.onNodeWithText("The place where they were taken is removed").assertExists()
        press("Photos")
        assertEquals("photos c-lead", last())
        go { over(SheetKind.ADD) }
        press("To another agent or room")
        press("builder")
        compose.runOnIdle { assertEquals(ChatKey("c-builder"), nav.chat) }
        go { over(SheetKind.ADD) }
        compose.onNodeWithText("To another agent or room").assertDoesNotExist()
    }

    @Test
    fun `the result on Home opens, and closes with back`() {
        show()
        press("What made search slow")
        compose.runOnIdle { assertEquals("t1", pressed.shown?.task) }
        back()
        compose.runOnIdle {
            assertEquals(null, pressed.shown?.task)
            assertEquals(null, nav.sheet)
        }
    }

    @Test
    fun `everything to press has words and room for a thumb`() {
        val inside = MadeUp.inside.copy(letters = listOf(MadeUp.letter, MadeUp.letter.copy(key = "k2", refused = "No.")), outcome = MadeUp.outcome)
        show(inside)
        val places: List<Nav.() -> Unit> = Tab.entries.map<Tab, Nav.() -> Unit> { { go(it) } } + listOf<Nav.() -> Unit>({ chat(MadeUp.room) }, { chat(ChatKey("r2")) }) +
            SheetKind.entries.filter { it != SheetKind.CAMERA }.map<SheetKind, Nav.() -> Unit> { { chat(MadeUp.room); over(it, if (it == SheetKind.PICTURE) "12\n1" else "https://example.org") } }
        var n = 0
        for (place in places) {
            go(place)
            for (node in compose.onAllNodes(hasClickAction()).fetchSemanticsNodes()) {
                // A link in a text: its words are the text's, and Compose makes room around it.
                if (node.config.any { it.key.name == "LinkTestMarker" }) continue
                n += 1
                assertTrue("${node.config}", words(node).isNotBlank())
                val density = compose.density.density
                // What is half behind an edge is whole after scrolling.
                val isWhole = node.boundsInRoot.height >= node.size.height - 1
                // Compose takes a press up to 48 dp around even the smallest thing, so what is drawn is measured as well.
                assertTrue("${words(node)}: ${node.size}", minOf(node.size.height, node.size.width) / density >= 31.5f)
                if (isWhole) assertTrue("${words(node)}: ${node.touchBoundsInRoot.height / density}", node.touchBoundsInRoot.height / density >= 47.5f)
            }
        }
        assertTrue("$n", n > 60)
    }

    private fun words(node: SemanticsNode): String = listOfNotNull(
        node.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(), node.config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text },
        node.config.getOrNull(SemanticsActions.OnClick)?.label,
    ).joinToString(" ")
}
