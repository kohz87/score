package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import app.score.companion.core.api.Newest
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.task.TaskForm
import app.score.companion.model.Getting
import app.score.companion.model.Inside
import app.score.companion.model.SharedTo
import app.score.companion.model.Stage
import app.score.companion.ui.CALM_MS
import app.score.companion.ui.Everything
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.Tab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The sheet "Share to Score", a newer app and the licences, pressed by a finger. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class SharePressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private var inside by mutableStateOf(MadeUp.inside)
    private var stage by mutableStateOf<Stage>(Stage.Inside)
    private val thing = Share("k1", 1, "How to choose a hosting plan\n\nhttps://example.com/guide")
    private val newest = Newest(10, "0.5.0", 5_000_000, "a".repeat(64))

    private fun show(first: Inside, at: Stage = Stage.Inside) {
        inside = first
        stage = at
        compose.setContent { ScoreLook(true) { Everything(stage, inside, pressed, MadeUp.now) } }
    }
    private fun press(words: String) = compose.onNodeWithText(words).performScrollTo().performClick()
    private fun stands(words: String) = compose.onNodeWithText(words).assertExists()
    private fun isnt(words: String) = compose.onNodeWithText(words).assertDoesNotExist()
    private fun back() = compose.runOnIdle { compose.activity.onBackPressedDispatcher.onBackPressed() }
    private fun calm() = compose.mainClock.advanceTimeBy(CALM_MS + 50)
    private val said get() = compose.runOnIdle { pressed.byFinger }

    @Test
    fun `behind the lock nothing of it is seen, and after it the main agent is chosen`() {
        show(MadeUp.inside.copy(share = thing), Stage.Locked)
        for (words in listOf("Share to Score", "lead", "How to choose a hosting plan")) isnt(words)
        compose.runOnIdle { stage = Stage.Inside }
        stands("How to choose a hosting plan")
        stands("example.com")
        calm()
        compose.onNodeWithContentDescription("What should happen with it?").performTextInput("Is it good?")
        press("Send to lead")
        assertEquals(listOf("share k1 to c-lead lead: Is it good?"), said)
    }

    @Test
    fun `another agent, a room, or a task, and all of it can be read before`() {
        show(MadeUp.inside.copy(share = thing))
        calm()
        isnt(thing.text)
        press("Read all of it")
        stands(thing.text)
        press("Release 2.4")
        press("Send to Release 2.4")
        press("New task")
        press("Go on to the task")
        compose.runOnIdle { inside = inside.copy(share = null) }
        isnt("Share to Score")
        assertEquals(listOf("share k1 to r1 Release 2.4: ", "task of k1"), said)
        compose.onNodeWithText("What needs doing").assertExists()
    }

    @Test
    fun `files are named with their size, and can't become a task`() {
        show(MadeUp.inside.copy(share = thing.copy(text = "", files = listOf(Enclosed("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77", "plan.pdf", null, 4_100, false, "k")), note = "“b.zip” is a kind of file that Score doesn’t take.")))
        stands("plan.pdf")
        stands("“b.zip” is a kind of file that Score doesn’t take.")
        isnt("New task")
        stands("A task takes words only, so files go to a chat.")
    }

    @Test
    fun `Back and a press beside it let it go, and say so to the model once`() {
        show(MadeUp.inside.copy(share = thing))
        back()
        assertEquals(listOf("drop k1"), said)
        compose.runOnIdle { inside = inside.copy(share = null) }
        isnt("Share to Score")
        compose.runOnIdle { inside = inside.copy(share = thing.copy(id = "k2")) }
        compose.onNodeWithContentDescription("Close").performTouchInput { click(Offset(centerX, 5f)) }
        assertEquals(listOf("drop k1", "drop k2"), said)
        // After the lock all of the screen is made anew, and in another order.
        compose.runOnIdle { inside = inside.copy(share = thing.copy(id = "k3")) }
        compose.runOnIdle { stage = Stage.Locked }
        compose.runOnIdle { stage = Stage.Inside }
        stands("Share to Score")
        back()
        assertEquals("drop k3", said.last())
    }

    /** The app under the finger chooses when, so it could wait until the finger is on its way. */
    @Test
    fun `a new thing in the place of the first can't be sent for a moment`() {
        compose.mainClock.autoAdvance = false
        show(MadeUp.inside.copy(share = thing))
        compose.mainClock.advanceTimeBy(300)
        compose.onNodeWithText("Send to lead").assertIsNotEnabled()
        compose.mainClock.advanceTimeBy(CALM_MS)
        compose.onNodeWithText("Send to lead").assertIsEnabled()
        compose.runOnUiThread {
            inside = inside.copy(share = Share("k2", 2, "Another thing"))
            Snapshot.sendApplyNotifications()
        }
        compose.mainClock.advanceTimeBy(100)
        compose.onNodeWithText("Another thing").assertExists()
        compose.onNodeWithText("Send to lead").assertIsNotEnabled().performClick()
        assertEquals(emptyList<String>(), pressed.byFinger)
        compose.mainClock.advanceTimeBy(CALM_MS)
        compose.onNodeWithText("Send to lead").assertIsEnabled()
    }

    @Test
    fun `sent is said only once Score has it, and the notification only when there will be one`() {
        val to = SharedTo("k1", ShareTo("c-lead", "t", true), "lead")
        val letter = Letter("k1", "c-lead", "Look at this.", 1, "t", true, shared = thing.text)
        show(MadeUp.inside.copy(share = thing))
        compose.runOnIdle { inside = inside.copy(share = null, sharedTo = to, letters = listOf(letter)) }
        stands("On its way to lead")
        isnt("Sent to lead")
        compose.runOnIdle { inside = inside.copy(letters = emptyList()) }
        stands("Sent to lead")
        stands("The answer comes in that chat.")
        compose.runOnIdle { inside = inside.copy(device = inside.device!!.run { app.score.companion.core.api.Device(id, name, linkedAt, approves, settings.copy(messages = true)) }) }
        stands("You get a notification when there is an answer.")
        compose.runOnIdle { inside = inside.copy(letters = listOf(letter.copy(refused = "This chat was closed in Score."))) }
        stands("This chat was closed in Score.")
        press("Open the chat")
        assertEquals("close share", said.last())
        isnt("Share to Score")
    }

    @Test
    fun `before Score was reached it says why there is nobody to choose, and sends nothing`() {
        show(Inside(share = thing))
        calm()
        compose.onNodeWithText("Choose where it goes").assertIsNotEnabled()
        compose.onNode(hasText("Score wasn’t reached yet", substring = true)).assertExists()
    }

    @Test
    fun `a task with words of another app shows them as such and offers no time`() {
        pressed.newTask.put(TaskForm("Read it", shared = thing.text))
        compose.setContent { ScoreLook(true) { Places(MadeUp.inside, pressed, MadeUp.now, Nav(Tab.TASKS, isNew = true)) } }
        stands("From another app, not written by you")
        stands(thing.text)
        isnt("Now")
        compose.onNode(hasText("Words of another app start nothing by themselves", substring = true)).assertExists()
        press("Nobody yet")
        compose.onNodeWithText("Create task").assertIsNotEnabled()
    }

    @Test
    fun `a newer app is one line under You and once behind the bell, and is got, looked at and saved by three presses`() {
        show(MadeUp.inside.copy(newest = newest))
        compose.onNodeWithContentDescription("What needs you: 2 things").performClick()
        stands("A newer Score app is ready")
        back()
        assertEquals(listOf("told of 10"), said)
        compose.runOnIdle { inside = inside.copy(toldOfApp = 10) }
        compose.onNodeWithContentDescription("What needs you: 2 things").performClick()
        isnt("A newer Score app is ready")
        back()
        compose.onNodeWithText("You").performClick()
        compose.onNodeWithText("This phone").performClick()
        press("A newer Score app is ready")
        press("Get it from Score")
        compose.runOnIdle { inside = inside.copy(getting = Getting.Coming) }
        compose.onNodeWithText("Get it from Score").assertIsNotEnabled()
        compose.runOnIdle { inside = inside.copy(getting = Getting.Ready(ByteArray(1))) }
        press("Save it on the phone")
        compose.runOnIdle { inside = inside.copy(getting = Getting.Saved) }
        compose.onNode(hasText("“Score-0.5.0.apk”", substring = true)).assertExists()
        assertEquals(listOf("get 10", "save app 10"), said.takeLast(2))
        press("Get it again")
        compose.runOnIdle { inside = inside.copy(getting = Getting.Not("No room.", ByteArray(1))) }
        stands("No room.")
        press("Save it on the phone")
        assertEquals(listOf("get 10", "save app 10"), said.takeLast(2))
    }

    @Test
    fun `an app that is too old says so, and gives the way to the newer one`() {
        show(Inside(newest = newest), Stage.TooOld("This app is too old for your Score. Update the app, then try again."))
        stands("This app is too old")
        press("Get it from Score")
        press("Try again")
        assertEquals(listOf("get 10", "again"), said)
    }

    @Test
    fun `the licences are a page with every library and its text`() {
        show(MadeUp.inside)
        compose.onNodeWithText("You").performClick()
        compose.onNodeWithText("This phone").performClick()
        press("Licences")
        val list = compose.onNode(hasScrollToIndexAction())
        list.performScrollToNode(hasText("okhttp-jvm", substring = true).or(hasText("okhttp-android", substring = true)))
        list.performScrollToNode(hasText("Inter (the letters)"))
        compose.onNodeWithText("Inter (the letters)").performClick()
        list.performScrollToNode(hasText("SIL OPEN FONT LICENSE", substring = true))
        back()
        isnt("Licences are")
        assertTrue(said.isEmpty())
    }

    @Test
    fun `too many own words say so, as in a chat`() {
        pressed.share.words.setTextAndPlaceCursorAtEnd("x".repeat(40_000))
        show(MadeUp.inside.copy(share = thing))
        calm()
        stands("Too long for one message")
        compose.onNodeWithText("Send to lead").assertIsNotEnabled()
    }
}
