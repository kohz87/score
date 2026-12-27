package app.score.companion

import android.content.pm.ActivityInfo
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.getAlignmentLinePosition
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import app.score.companion.core.api.ScreenRow
import app.score.companion.core.api.Screens
import app.score.companion.core.screen.Spot
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stage
import app.score.companion.model.Watched
import app.score.companion.ui.Everything
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.clock
import app.score.companion.ui.screen.lastUsed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The ways to an agent's screen and back, zooming, the whole phone, and Stop. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class ScreenPressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private var inside by mutableStateOf(MadeUpScreens.home())
    private var stage: Stage by mutableStateOf(Stage.Inside)
    private val live = MadeUpScreens.drawn(MadeUpScreens.live)
    private val pressed = Pressed().also { it.screens["designer"] = live }

    private fun show(what: Inside = MadeUpScreens.home()) {
        inside = what
        compose.setContent { ScoreLook(true) { Everything(stage, inside, pressed, MadeUp.now) } }
        compose.waitForIdle()
    }
    private fun back() { compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }; compose.waitForIdle() }
    private fun press(words: String) = compose.onNode(hasText(words, substring = true) and hasClickAction()).performClick().also { compose.waitForIdle() }
    private fun title(words: String) = compose.onNode(hasText(words) and isHeading()).assertExists()
    private fun there(words: String) = compose.onNodeWithText(words, substring = true).assertExists()
    private fun gone(words: String) = compose.onNodeWithText(words, substring = true).assertDoesNotExist()
    private fun picture(): SemanticsNodeInteraction = compose.onNodeWithContentDescription("picture of designer’s screen", substring = true, ignoreCase = true)
    private fun looks() = pressed.watching.values.filter { it.third }.map { it.first to it.second }

    @Test
    fun `Home leads to the screen, and Back to Home`() {
        show(MadeUpScreens.home(more = 1))
        assertEquals(listOf("designer" to Spot.CARD), looks())
        press("designer’s screen")
        title("designer’s screen")
        assertEquals("designer", pressed.shown?.screen)
        assertEquals(listOf("designer" to Spot.PAGE), looks())
        there("Compare the kettle with two others")
        back()
        press("and 1 more")
        title("Screens")
        assertEquals(Page(PageKind.SCREENS), pressed.shown?.page)
        press("designer")
        title("designer’s screen")
        back()
        title("Screens")
    }

    @Test
    fun `without a screen in use there is no card, and an older Score says so on You`() {
        show(MadeUpScreens.inside)
        gone("designer’s screen")
        assertEquals(emptyList<Any>(), looks())
        inside = MadeUpYou.of { copy(screens = Screens(emptyList(), emptyList())) }
        press("You")
        there("Nobody works on one now")
        press("Screens")
        there("No agent has a screen of its own.")
    }

    /** Nothing else tells the phone when they give it back. */
    @Test
    fun `one that somebody took over is asked for in the list too, without a picture`() {
        pressed.screens["designer"] = Watched(MadeUpScreens.detail("person", why = "Somebody has control of it on the web."))
        show(MadeUpYou.of { copy(screens = MadeUpScreens.all) })
        press("You")
        press("Screens")
        there("Somebody has control of it on the web.")
        assertEquals(listOf("designer" to Spot.CARD), looks())
        pressed.screens["designer"] = live
        picture().assertExists()
        assertEquals(listOf("designer" to Spot.CARD), looks())
    }

    @Test
    fun `a chat and a task lead there too, and nothing is asked for a line`() {
        show(MadeUpScreens.inRoom)
        press("Chats")
        press("Start page")
        assertEquals(emptyList<Any>(), looks())
        press("Watch designer’s screen")
        title("designer’s screen")
        // It is that chat already: the way there is Back.
        press("Open the chat")
        assertEquals(ChatKey("r2"), pressed.shown?.chat)
        assertEquals(null, pressed.shown?.screen)
    }

    @Test
    fun `a press zooms in and out, and only what is zoomed is moved`() {
        show()
        press("designer’s screen")
        there("Press the picture to zoom in")
        picture().performClick()
        there("Drag to move, press to zoom out")
        assertEquals(listOf("designer" to Spot.LARGE), looks())
        picture().performTouchInput { swipeLeft() }
        there("Drag to move, press to zoom out")
        picture().performClick()
        there("Press the picture to zoom in")
        assertEquals(listOf("designer" to Spot.PAGE), looks())
        picture().performTouchInput { swipeUp() }
        there("Press the picture to zoom in")
        picture().performTouchInput { pinch(center + Offset(-20f, 0f), center + Offset(-150f, 0f), center + Offset(20f, 0f), center + Offset(150f, 0f)) }
        there("Drag to move, press to zoom out")
    }

    @Test
    fun `the whole phone turns on its side and back again`() {
        show()
        press("designer’s screen")
        compose.onNodeWithContentDescription("Full screen").performClick()
        compose.waitForIdle()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, compose.activity.requestedOrientation)
        assertEquals(listOf("designer" to Spot.LARGE), looks())
        there("Live")
        gone("Open the chat")
        press("Stop")
        there("Stop designer?")
        press("Keep going")
        press("Back")
        title("designer’s screen")
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, compose.activity.requestedOrientation)
        assertTrue(pressed.all.none { "stop" in it })
    }

    @Test
    fun `Stop asks once, for the work that stood there, and the page says how it went`() {
        show()
        press("designer’s screen")
        press("Stop")
        there("It ends this work now. What it has made so far is kept.")
        there("Then it goes on with the next thing: The photo for the start page")
        // The person goes on looking while they decide.
        assertEquals(listOf("designer" to Spot.PAGE), looks())
        press("Stop it")
        assertEquals("stop screen designer r", pressed.all.last())
        pressed.screens["designer"] = live.copy(stopping = "r")
        compose.onNodeWithText("Stopping…").assertIsNotEnabled()
        pressed.screens["designer"] = Watched(MadeUpScreens.detail("off", null, stopped = true), picture = MadeUpScreens.shop, stoppedAt = MadeUpScreens.then)
        there("The last picture before it stopped")
        there("You stopped it")
        there("Stopped")
        gone("Open the chat")
        press("All screens")
        title("Screens")
    }

    @Test
    fun `another work that began while the sheet stood there isn't stopped`() {
        show()
        press("designer’s screen")
        press("Stop")
        pressed.screens["designer"] = live.copy(detail = MadeUpScreens.detail(run = "other"))
        there("This work has finished already.")
        gone("Stop it")
        assertTrue(pressed.all.none { it.startsWith("stop") })
    }

    @Test
    fun `that it has finished is said only when Score said so`() {
        show()
        press("designer’s screen")
        press("Stop")
        for ((now, words) in listOf(
            Watched(MadeUpScreens.detail("person", null, why = "Somebody works on this screen.")) to "Somebody has taken over this screen",
            Watched(trouble = "Something went wrong in Score.") to "Something went wrong in Score.",
            Watched() to "Score hasn’t said how it goes there now",
            live.copy(detail = MadeUpScreens.detail(stop = null)) to "only be stopped on the web",
        )) {
            pressed.screens["designer"] = now
            compose.onNode(hasText(words, substring = true) and hasAnyAncestor(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle))).assertExists()
            gone("This work has finished already.")
            gone("Stop it")
        }
        pressed.screens["designer"] = Watched(MadeUpScreens.detail("off", null))
        there("This work has finished already.")
    }

    @Test
    fun `a work that goes on after its Stop can be asked to end once more`() {
        pressed.screens["designer"] = live.copy(stopping = "r", isSlowToStop = true)
        show()
        press("designer’s screen")
        press("Stop again")
        assertEquals("stop screen designer r", pressed.all.last())
        gone("Stop designer?")
    }

    @Test
    fun `what can't be watched is in use, and not live`() {
        val screens = MadeUpScreens.all
        for ((state, words) in listOf("live" to "Live now", "person" to "In use", "web" to "In use", "starting" to "In use")) {
            assertEquals("Last used yesterday, 09:12", lastUsed(screens.rest[1], MadeUp.now))
            val inside = MadeUpYou.of { copy(screens = Screens(listOf(ScreenRow("designer", state)), screens.rest)) }
            if (state == "live") show(inside) else this.inside = inside
            pressed.screens.remove("designer")
            if (state == "live") { press("You"); compose.onNode(hasText("Screens") and hasClickAction()).performScrollTo(); press("Screens") }
            compose.waitForIdle()
            compose.onNode(hasText(words) and isHeading()).assertExists()
            assertEquals(edges("builder").left.value, edges("designer").left.value, .6f)
            // Its own page is newer than the list.
            pressed.screens["designer"] = Watched(MadeUpScreens.detail("person", null))
            compose.waitForIdle()
            compose.onNode(hasText("In use") and isHeading()).assertExists()
        }
    }

    private fun edges(words: String) = compose.onAllNodes(hasText(words) and !hasClickAction(), useUnmergedTree = true).onFirst().getUnclippedBoundsInRoot()
    private fun baseline(words: String) = compose.onAllNodes(hasText(words), useUnmergedTree = true).onFirst().run { getUnclippedBoundsInRoot().top + getAlignmentLinePosition(FirstBaseline) }

    @Test
    fun `on its page all words stand at one edge and on one line`() {
        pressed.screens["designer"] = live.copy(detail = MadeUpScreens.detail(steps = 14))
        show()
        press("designer’s screen")
        val picture = compose.onNodeWithContentDescription("Live picture of", substring = true).getUnclippedBoundsInRoot()
        assertEquals(picture.left.value, edges("Press the picture to zoom in").left.value, .6f)
        val card = edges("What it does").left.value
        assertEquals(card, edges("8 earlier").left.value, .6f)
        val step = MadeUpScreens.detail(steps = 14).steps.last()
        assertEquals(card, edges(clock(step.then)).left.value, .6f)
        assertEquals(baseline(step.words).value, baseline(clock(step.then)).value, .6f)
    }

    @Test
    fun `both buttons are equally high with any letters, and never broken`() {
        var scale by mutableStateOf(1f)
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, scale)) { ScoreLook(true) { Everything(stage, inside, pressed, MadeUp.now) } }
        }
        press("designer’s screen")
        var lines = 0f
        for (now in listOf(1f, 1.15f, 1.3f, 1.5f, 2f)) {
            scale = now
            compose.waitForIdle()
            val (chat, stop) = listOf("Open the chat", "Stop").map { compose.onNode(hasText(it) and hasClickAction()).getUnclippedBoundsInRoot() }
            assertEquals("$now", chat.height.value, stop.height.value, .6f)
            assertEquals("$now", chat.width.value, stop.width.value, .6f)
            assertEquals("$now", now > 1.15f, stop.top >= chat.bottom)
            lines = edges("Open the chat").height.value / now
            assertTrue("$now: $lines", lines < 30)
        }
    }

    @Test
    fun `where Score can't stop it, there is no button, and the lock lets go of the picture`() {
        pressed.screens["designer"] = live.copy(detail = MadeUpScreens.detail(stop = null))
        show()
        press("designer’s screen")
        there("Stop it on the web.")
        compose.onNode(hasText("Stop") and hasClickAction()).assertDoesNotExist()
        stage = Stage.Locked
        compose.waitForIdle()
        assertEquals(emptyMap<Any, Any>(), pressed.watching)
        stage = Stage.Inside
        compose.waitForIdle()
        title("designer’s screen")
    }

    @Test
    fun `a card that is scrolled away isn't looked at`() {
        val long = MadeUpScreens.home().run { copy(talks = talks + (MadeUp.main to MadeUpScreens.long)) }
        show(long)
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("line 40", substring = true))
        compose.waitForIdle()
        assertEquals(emptyList<Any>(), looks())
    }
}
