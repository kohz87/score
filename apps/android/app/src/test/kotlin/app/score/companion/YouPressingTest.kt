package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import app.score.companion.model.Inside
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stage
import app.score.companion.model.UnderYou
import app.score.companion.ui.Everything
import app.score.companion.ui.ScoreLook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** You and what stands under it, by the finger, the back gesture and TalkBack. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class YouPressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private var stage by mutableStateOf<Stage>(Stage.Inside)
    private var inside by mutableStateOf(MadeUpYou.inside)

    private fun show(what: Inside = MadeUpYou.inside, letters: Float = 1f) {
        inside = what
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) { ScoreLook(true) { Everything(stage, inside, pressed, MadeUp.now) } }
        }
        tab("You").performClick()
    }
    private fun back() { compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }; compose.waitForIdle() }
    private fun tab(name: String) = compose.onNode(hasText(name) and isSelectable())
    private fun press(words: String) = compose.onNode(hasText(words, substring = true) and hasClickAction()).performScrollTo().performClick().also { compose.waitForIdle() }
    private fun title(words: String) = compose.onNode(hasText(words) and isHeading()).assertExists()
    private fun hasTabs() = compose.onAllNodesWithText("Chats").fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `You leads to every page, Back goes one step at a time, and the bar stands one level under You`() {
        show()
        compose.onNodeWithText("$2.57 in 7 days, 6 problems").assertExists()
        for ((row, name) in listOf("Knowledge" to "Knowledge", "Screens" to "Screens", "Reports" to "Reports", "This phone" to "This phone", "Agents" to "Agents")) {
            press(row)
            title(name)
            assertEquals(true, hasTabs())
            tab("You").assertIsSelected()
            back()
            title("You")
        }
        press("Agents")
        press("lead")
        title("lead")
        assertFalse(hasTabs())
        press("What it remembers")
        title("What lead remembers")
        assertFalse(hasTabs())
        // Not to Knowledge, where the same page stands too.
        back()
        title("lead")
        press("Model")
        title("Model of lead")
        assertEquals(Page(PageKind.MODEL, "lead"), pressed.shown?.page)
        assertFalse(hasTabs())
        for (name in listOf("lead", "Agents", "You")) { back(); title(name) }
        back()
        tab("Home").assertIsSelected()
        // The tab leads to You itself, wherever the person was under it.
        tab("You").performClick()
        press("Agents")
        tab("You").performClick()
        title("You")
    }

    @Test
    fun `the place survives turning the phone, the end of the app and the lock`() {
        val turning = StateRestorationTester(compose)
        turning.setContent { ScoreLook(true) { Everything(stage, inside, pressed, MadeUp.now) } }
        tab("You").performClick()
        press("Reports")
        compose.onNodeWithText("4 weeks").performClick()
        turning.emulateSavedInstanceStateRestore()
        compose.onNodeWithText("4 weeks").assertIsSelected()
        back()
        press("Agents")
        press("builder")
        turning.emulateSavedInstanceStateRestore()
        title("builder")
        stage = Stage.Locked
        compose.waitForIdle()
        compose.onNodeWithText("builder").assertDoesNotExist()
        stage = Stage.Inside
        compose.waitForIdle()
        title("builder")
        back()
        title("Agents")
    }

    @Test
    fun `what went wrong leads to its task or its chat and back to Reports, and the rest is only a line`() {
        show()
        press("Reports")
        press("Compare three hosting plans")
        assertEquals("t2", pressed.shown?.task)
        back()
        title("Reports")
        press("Morning numbers")
        assertEquals("r1" to "t", pressed.shown?.chat?.run { chatId to topicId })
        assertFalse(hasTabs())
        back()
        title("Reports")
        compose.onNodeWithText("The page wasn’t reached, 3 times, last Tue 7:00").assertExists()
        compose.onNodeWithText("Tidy the old notes").performScrollTo().assert(hasClickAction().not())
        compose.onNodeWithText("3 more on the web").assertExists()
        // Into a chat from anywhere else, Back leads to the list as ever.
        back()
        title("You")
    }

    @Test
    fun `Pause all asks once, and Resume all is one press`() {
        show()
        press("Agents")
        compose.onNodeWithText("All 4 may work").assertExists()
        press("Pause all agents")
        compose.onNodeWithText("Running tasks finish their current step. Tasks that haven’t begun", substring = true).assertExists()
        press("Not now")
        press("Pause all agents")
        back()
        title("Agents")
        assertEquals(emptyList<String>(), pressed.byFinger)
        press("Pause all agents")
        compose.onNodeWithText("Pause all").performClick()
        assertEquals(listOf("pause all"), pressed.byFinger)
        inside = MadeUpYou.of { copy(agents = MadeUpYou.agents(everyone = true)) }
        compose.onNodeWithText("Everyone is paused").assertExists()
        assertEquals(4, compose.onAllNodesWithText("Paused", useUnmergedTree = true).fetchSemanticsNodes().size)
        compose.onNodeWithText("Pause again").assertDoesNotExist()
        inside = MadeUpYou.of { copy(agents = MadeUpYou.agents(everyone = true), notHeld = setOf(UnderYou.ALL)) }
        press("Pause again")
        assertEquals(listOf("pause all", "pause all"), pressed.byFinger)
        press("Resume all")
        assertEquals(listOf("pause all", "pause all", "resume all"), pressed.byFinger)
        // One alone can't be resumed while everyone is paused, and its page says where that ends.
        press("builder")
        compose.onNodeWithText("Pause builder").assertDoesNotExist()
        press("Everyone is paused")
        title("Agents")
    }

    @Test
    fun `the switch of an agent pauses and resumes it, and a coding agent's model is only a line`() {
        show()
        press("Agents")
        press("builder")
        compose.onNodeWithText("Claude Code, its own model").assert(hasClickAction().not())
        compose.onNodeWithText("Pause builder").assertIsOff().performClick()
        inside = MadeUpYou.of { copy(agents = MadeUpYou.agents("builder")) }
        compose.onNodeWithText("Paused, starts nothing new").assertExists()
        compose.onNodeWithText("Pause builder").assertIsOn().performClick()
        assertEquals(listOf("pause builder", "resume builder"), pressed.byFinger)
    }

    @Test
    fun `a model is chosen from the list, one for later isn't, and many can be searched`() {
        show()
        press("Agents")
        press("lead")
        press("Model")
        fun row(words: String) = compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(words)).let { compose.onNodeWithText(words) }
        row("Claude Sonnet 5.6").assertIsSelected()
        row("Claude Opus 5.6").assertIsNotEnabled()
        compose.onNodeWithText("Find a model").assertDoesNotExist()
        row("Claude Haiku 5").assertIsNotSelected().performClick()
        assertEquals(listOf("model lead claude-haiku-5"), pressed.byFinger)
        inside = MadeUpYou.of { copy(models = mapOf("lead" to MadeUpYou.many)) }
        compose.onNode(hasContentDescription("Find a model")).performTextInput("model 287")
        row("Model 287").performClick()
        compose.onNodeWithText("Model 28").assertDoesNotExist()
        assertEquals("model lead model-287", pressed.byFinger.last())
    }

    @Test
    fun `a phone without the second key pauses, and says where the rest is done`() {
        show(MadeUpYou.of { copy(agents = MadeUpYou.agents("lead")) }.copy(device = MadeUpYou.noKey))
        press("Agents")
        compose.onNodeWithText("it can only pause", substring = true).assertExists()
        inside = MadeUpYou.of { copy(agents = MadeUpYou.agents(everyone = true)) }.copy(device = MadeUpYou.noKey)
        compose.onNodeWithText("Resume all").performScrollTo().assertIsNotEnabled()
    }

    @Test
    fun `TalkBack hears the bars as one line with what isn't known`() {
        show(MadeUpYou.of { copy(reports = mapOf(Page.WEEK to MadeUpYou.partly)) })
        press("Reports")
        compose.onNodeWithContentDescription("Billed: Sat not known, Sun $0.00, Mon $12.40, Tue $1,204.50 and more that isn’t known, Wed not known, Thu <$0.01, Fri $3.00").assertExists()
        compose.onNodeWithText("4 runs not known · 1 still running").assertExists()
        compose.onNodeWithText("At least 940 tokens read, 12 written").assertExists()
        // A coding agent without a price, and an agent of which nothing is known: never $0.
        compose.onNodeWithText("no price").assertExists()
        compose.onNode(hasText("reviewer") and hasText("not known")).assertExists()
    }

    @Test
    @Config(qualifiers = "w320dp-h569dp")
    fun `with the largest letters on a narrow phone no amount and no name is cut`() {
        show(letters = 2f)
        press("Reports")
        fun whole(words: String) = compose.onNodeWithText(words, substring = true, useUnmergedTree = true).fetchSemanticsNode().let { node ->
            val laid = mutableListOf<TextLayoutResult>()
            node.config[SemanticsActions.GetTextLayoutResult].action!!(laid)
            val lines = laid.single()
            assertFalse(words, lines.didOverflowHeight || (0..<lines.lineCount).any(lines::isLineEllipsized))
        }
        for (words in listOf("4 weeks", "$2.57", "3.1 million", "$0.66", "≈ $14.20", "Work by agent", "$1.02", "subscription")) whole(words)
        back()
        press("Agents")
        for (words in listOf("lead", "builder", "reviewer", "designer")) whole(words)
    }

    @Test
    @Config(qualifiers = "w640dp-h320dp-land")
    fun `on a phone that lies on its side every row and button is reached`() {
        show()
        press("Reports")
        for (words in listOf("Tidy the old notes", "3 more on the web")) compose.onNodeWithText(words, substring = true).performScrollTo().assertIsDisplayed()
        back()
        press("This phone")
        compose.onNodeWithText("Licences").performScrollTo().assertIsDisplayed()
        back()
        press("Agents")
        press("Pause all agents")
        compose.onNodeWithText("Pause all").performScrollTo().performClick()
        assertEquals("pause all", pressed.byFinger.last())
        compose.onNodeWithText("designer").performScrollTo().assertIsDisplayed()
        press("lead")
        press("Model")
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("new-model"))
        compose.onNodeWithText("new-model").assertIsDisplayed()
    }

    @Test
    fun `Home's card on notifications opens its sheet from everywhere, and This phone has all that You had`() {
        show(MadeUpYou.inside.copy(way = null))
        tab("Home").performClick()
        press("Choose")
        compose.onNodeWithText("How this phone is told").assertExists()
        back()
        tab("Home").assertIsSelected()
        tab("You").performClick()
        press("This phone")
        for (words in listOf("May interrupt me", "Safety", "Something needs me", "How this phone is told", "Hide details in notifications", "Quiet hours", "Lock this app", "Unlink this phone", "The Score app", "Licences"))
            compose.onNode(hasText(words) and SemanticsMatcher("shown") { true }).performScrollTo()
        press("Quiet hours")
        compose.onNodeWithText("Quiet at night").assertExists()
        back()
        title("This phone")
        press("Unlink this phone")
        press("Unlink")
        assertEquals("unlink", pressed.byFinger.last())
    }
}
