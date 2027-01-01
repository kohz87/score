package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.api.Approval
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.Presses
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The card that can be allowed for the rest of the job too, on the real sheet. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class ForJobPressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val nav = Nav()
    private var inside by mutableStateOf(MadeUp.inside)

    /** The model's part: what was seen goes into the review. */
    private val presses = object : Presses by pressed {
        override fun saw(approvalId: String, now: Glimpse) {
            inside = inside.copy(reviews = inside.reviews + (approvalId to inside.reviews.getValue(approvalId).saw(now)))
        }
    }
    private fun show(vararg all: Approval, size: DpSize = DpSize(320.dp, 460.dp), letters: Float = 1f) {
        inside = MadeUp.inside.copy(waiting = all.toList(), reviews = Review.all(all.toList(), emptyMap()))
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) {
                ScoreLook(true) { Box(Modifier.requiredSize(size)) { Places(inside, presses, MadeUp.now, nav) } }
            }
        }
        compose.runOnIdle { nav.over(SheetKind.NEEDS) }
        compose.waitForIdle()
    }
    private fun long(lines: Int, forJob: String = "Exactly this command") =
        MadeUp.with(MadeUp.check.run { Approval(id, agentId, agentName, title, List(lines) { "echo $it" }.joinToString("\n"), this.lines, chatId, null, at) }, forJob)
    private fun drag(by: Float) {
        val list = compose.onNode(hasScrollAction() and SemanticsMatcher("up and down") { SemanticsProperties.VerticalScrollAxisRange in it.config })
        list.performTouchInput { down(center); moveBy(Offset(0f, if (by < 0) -20f else 20f)); moveBy(Offset(0f, by)); cancel() }
        compose.waitForIdle()
    }
    private fun top(words: String) = compose.onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode().positionInRoot.y

    @Test
    fun `it says what it covers, and is a button of its own, and a card without it stays as it was`() {
        show(MadeUp.check, MadeUp.push)
        compose.onNode(hasText("For the rest of this job") and hasText(MadeUp.check.forJob!!)).assertExists()
        assertEquals(1, compose.onAllNodesWithText("Allow for this job").fetchSemanticsNodes().size)
        for (words in listOf("Approve once", "Allow for this job", "Approve"))
            compose.onNodeWithText(words).performScrollTo().assertIsEnabled().assertHeightIsAtLeast(48.dp).performClick()
        assertEquals(listOf("approve j", "approve j for the job", "approve a"), pressed.byFinger)
        compose.runOnIdle { inside = inside.copy(answering = setOf("j")) }
        for (words in listOf("Approve once", "Allow for this job")) compose.onNodeWithText(words).assertIsNotEnabled()
    }

    @Test
    fun `it can be pressed only after its own words were read, and no button moves when one is switched on`() {
        val card = long(60, "Exactly this command, in this folder. ".repeat(12).trim())
        show(card)
        // From the title, which scrolls with them, to each button.
        fun places() = listOf("Refuse", "Approve once", "Allow for this job").map { top(it) - top("Run a command") }
        compose.onNodeWithText("Approve once").assertIsNotEnabled()
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        val before = places()
        fun review() = inside.reviews.getValue(card.id)
        var steps = 0
        while (review().yes(card) == null && steps++ < 200) drag(-60f)
        compose.onNodeWithText("Approve once").assertIsEnabled()
        assertNull("Its words end below the screen", review().yesForJob(card))
        compose.onNodeWithText("Allow for this job").assertIsNotEnabled()
        assertEquals(before, places())
        while (review().yesForJob(card) == null && steps++ < 400) drag(-60f)
        assertNotNull(review().yesForJob(card))
        compose.onNodeWithText("Allow for this job").assertIsEnabled()
        assertEquals(before, places())
    }

    @Test
    fun `straight to its end, neither can be pressed`() {
        show(long(60))
        drag(-20_000f)
        compose.onNodeWithText("Allow for this job").assertIsDisplayed().assertIsNotEnabled()
        compose.onNodeWithText("Approve once").assertIsNotEnabled()
    }

    @Test
    fun `on a small phone with the largest letters no button loses a letter`() {
        show(MadeUp.check, size = DpSize(280.dp, 460.dp), letters = 2f)
        for (words in listOf("Refuse", "Approve once", "Allow for this job")) {
            val out = mutableListOf<TextLayoutResult>()
            val node = compose.onNodeWithText(words, useUnmergedTree = true).performScrollTo().fetchSemanticsNode()
            node.config.getOrNull(SemanticsActions.GetTextLayoutResult)!!.action!!(out)
            val laid = out.single()
            assertEquals(words, words.length, laid.getLineEnd(laid.lineCount - 1))
            for (line in 0..<laid.lineCount) {
                assertTrue("$words is wider than its room", laid.getLineRight(line) - laid.getLineLeft(line) <= laid.size.width + 1)
                assertTrue("$words is broken inside a word", line == laid.lineCount - 1 || words[laid.getLineEnd(line) - 1] == ' ')
            }
        }
    }
}
