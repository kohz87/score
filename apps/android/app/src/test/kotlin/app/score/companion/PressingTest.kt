package app.score.companion

import android.Manifest.permission.CAMERA
import android.app.TimePickerDialog
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.model.LinkStep
import app.score.companion.model.Stage
import app.score.companion.model.linkingEnded
import app.score.companion.ui.Chip
import app.score.companion.ui.Everything
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.bodyOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** What a finger, the back gesture and TalkBack find. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class PressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()

    private fun show(stage: Stage = Stage.Inside) = compose.setContent { ScoreLook(true) { Everything(stage, MadeUp.inside, pressed, MadeUp.now) } }
    private fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
    private fun tab(name: String) = compose.onNode(hasText(name) and isSelectable())

    @Test
    fun `back closes the sheet, then goes Home, then leaves`() {
        show()
        tab("Tasks").performClick()
        tab("Tasks").assertIsSelected()
        compose.onNodeWithContentDescription("What needs you: 2 things").performClick()
        compose.onNodeWithText("Push the release branch?").assertExists()
        // What lies under the sheet isn't there for TalkBack.
        compose.onNodeWithText("Dark mode on phones").assertDoesNotExist()
        back()
        compose.onNodeWithText("Push the release branch?").assertDoesNotExist()
        compose.onNodeWithText("Dark mode on phones").assertExists()
        back()
        tab("Home").assertIsSelected()
        assertFalse(compose.activity.isFinishing)
        back()
        compose.waitForIdle()
        assertTrue(compose.activity.isFinishing)
    }

    @Test
    fun `a switch says what it is and how it stands, and the whole row is one`() {
        show()
        tab("You").performClick()
        compose.onNodeWithText("This phone").performClick()
        compose.onNodeWithText("Something needs me").assertIsOn().assertHeightIsAtLeast(48.dp)
        compose.onNodeWithText("Every message of an agent").assertIsOff().performClick()
        assertTrue(pressed.settings.messages)
        compose.onNodeWithText("Lock this app").performScrollTo().performClick()
        compose.onNodeWithText("After 30 minutes away").performClick()
        assertEquals("lock after 30", pressed.all.last())
    }

    @Test
    fun `with large letters a chip gets the room its words need`() {
        var width = 0
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, 1.5f)) {
                ScoreLook(true) { Box(Modifier.onSizeChanged { width = it.width }) { Chip("Starts tomorrow at 09:00, or as soon as the other one is done") } }
            }
        }
        compose.waitForIdle()
        assertTrue("$width", width > 250)
    }

    @Test
    fun `unlinking asks once more`() {
        show()
        tab("You").performClick()
        compose.onNodeWithText("This phone").performClick()
        compose.onNodeWithText("Unlink this phone").performScrollTo().performClick()
        assertTrue(pressed.byFinger.isEmpty())
        compose.onNodeWithText("Keep it").performClick()
        assertTrue(pressed.byFinger.isEmpty())
        compose.onNodeWithText("Unlink this phone").performClick()
        compose.onNodeWithText("Unlink").performClick()
        assertEquals(listOf("unlink"), pressed.byFinger)
    }

    @Test
    fun `nothing is offered that doesn't work yet`() {
        show(Stage.Linking(LinkStep.Ready()))
        compose.onNodeWithText("Type the address instead").assertDoesNotExist()
        compose.onNodeWithContentDescription("Scan the code").assert(hasClickAction())
        compose.onNodeWithText("Link this phone").assert(isHeading())
    }

    @Test
    fun `without the camera it says so, and leads to the phone's settings`() {
        shadowOf(compose.activity.application).denyPermissions(CAMERA)
        show(Stage.Linking(LinkStep.Ready()))
        compose.onNodeWithContentDescription("Scan the code").performClick()
        val asked = shadowOf(compose.activity).lastRequestedPermission
        assertEquals(listOf(CAMERA), asked.requestedPermissions.toList())
        @Suppress("DEPRECATION") // Android's own way to answer.
        compose.runOnUiThread { compose.activity.onRequestPermissionsResult(asked.requestCode, asked.requestedPermissions, intArrayOf(-1)) }
        compose.onNodeWithText("Open the phone’s settings").performScrollTo().performClick()
        compose.waitForIdle()
        // Android's own question for the right is among them.
        val opened = generateSequence { shadowOf(compose.activity).nextStartedActivity }.map { it.action }.toList()
        assertTrue("$opened", android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS in opened)
    }

    @Test
    fun `Home's card folds and opens again`() {
        show()
        compose.onNodeWithText("2 things need you").assertExists()
        compose.onNodeWithText("Good evening").performClick()
        compose.onNodeWithText("2 things need you").assertDoesNotExist()
        compose.onNodeWithText("Good evening").performClick()
        compose.onNodeWithText("2 things need you").assertExists()
    }

    @Test
    fun `a room that waits for the person says what it asks`() {
        show()
        tab("Chats").performClick()
        compose.onNodeWithText("Asks: push the release branch?", substring = true).assertExists()
    }

    @Test
    fun `the clock for quiet hours goes when the app locks`() {
        val stage = mutableStateOf<Stage>(Stage.Inside)
        compose.setContent { ScoreLook(true) { Everything(stage.value, MadeUp.inside, pressed, MadeUp.now) } }
        tab("You").performClick()
        compose.onNodeWithText("This phone").performClick()
        compose.onNodeWithText("Quiet hours").performScrollTo().performClick()
        compose.onNodeWithText("22:00").performClick()
        compose.waitForIdle()
        val clock = ShadowDialog.getLatestDialog()
        assertTrue(clock is TimePickerDialog && clock.isShowing)
        stage.value = Stage.Locked
        compose.waitForIdle()
        assertFalse(clock.isShowing)
    }

    @Test
    fun `what went wrong stands there with its short code`() {
        show(Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.CANT_SIGN, "HK")))))
        compose.onNodeWithText("the key can’t sign", substring = true).assertExists()
        compose.onNodeWithText("Details: N5-HK-A", substring = true).assertExists()
    }

    @Test
    fun `the number is read digit by digit, and can be cancelled`() {
        show(Stage.Linking(LinkStep.Number("247 937", false)))
        compose.onNodeWithContentDescription("2 4 7 9 3 7").assertExists()
        compose.onAllNodesWithText("can’t approve", substring = true).fetchSemanticsNodes().let { assertEquals(1, it.size) }
        back()
        assertEquals(listOf("cancel"), pressed.all)
    }

    @Test
    fun `each shape of the contract has a body, and one of a newer Score too`() {
        val shapes = Regex("'([a-z-]+)',").findAll(java.io.File(System.getProperty("score.app"), "../../../packages/contract/src/agent-shapes.ts").readText())
            .map { it.groupValues[1] }.toList()
        assertTrue(shapes.size > 20)
        assertEquals(9, shapes.map(::bodyOf).toSet().size)
        assertEquals(bodyOf("ball"), bodyOf("something-new"))
    }
}
