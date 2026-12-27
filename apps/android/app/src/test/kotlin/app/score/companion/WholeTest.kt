package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.ApprovalPart
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.talk.Talk
import app.score.companion.model.Inside
import app.score.companion.model.Stage
import app.score.companion.ui.Everything
import app.score.companion.ui.ScoreLook
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What was found when the whole app was read once from its first screen to its last. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class WholeTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun show(inside: Inside, letters: Float = 1f) = compose.setContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) { ScoreLook(true) { Everything(Stage.Inside, inside, Pressed(), MadeUp.now) } }
    }
    private fun back() = compose.runOnIdle { compose.activity.onBackPressedDispatcher.onBackPressed() }

    @Test
    fun `an approval in a chat leads to its answers, and a row that can't do anything isn't a button`() {
        val message = Message("9", "builder", "2026-12-25T18:40:00Z", false, listOf(ApprovalPart("a")))
        show(MadeUp.inside.copy(talks = mapOf(MadeUp.room to Talk().newest(Messages(listOf(message), null, 5))), canLock = false))
        compose.onNodeWithText("Chats").performClick()
        compose.onNodeWithText("Release 2.4").performClick()
        compose.onNode(hasText("on the web", substring = true)).assertDoesNotExist()
        compose.onNodeWithText("This needs your yes").performClick()
        compose.onNodeWithText("Refuse").assertExists()
        repeat(3) { back() }
        compose.onNodeWithText("You").performClick()
        compose.onNodeWithText("This phone").performClick()
        compose.onNodeWithText("Lock this app").performScrollTo().assert(hasClickAction().not())
    }

    @Test
    @Config(qualifiers = "w320dp-h569dp")
    fun `with large letters on a narrow phone the names of the chats can still be told apart`() {
        show(MadeUp.inside, 1.5f)
        compose.onNodeWithText("Chats").performClick()
        for (name in listOf("Start page", "Release 2.4", "Hosting")) {
            val laid = mutableListOf<TextLayoutResult>()
            compose.onNodeWithText(name, useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(laid)
            val lines = laid.single()
            assertFalse(name, lines.didOverflowHeight || (0..<lines.lineCount).any(lines::isLineEllipsized))
        }
    }

    @Test
    fun `with large letters the button for a new task is the plus alone, and says what it is`() {
        show(MadeUp.inside, 1.3f)
        compose.onNodeWithText("Tasks").performClick()
        compose.onNodeWithText("New task").assertDoesNotExist()
        val button = compose.onNodeWithContentDescription("New task").fetchSemanticsNode()
        assertTrue("${button.size}", button.size.width <= with(compose.density) { 64.dp.roundToPx() })
        compose.onNodeWithContentDescription("New task").performClick()
        compose.onNodeWithText("What needs doing").assertExists()
    }
}
