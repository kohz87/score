package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.TextPart
import app.score.companion.core.talk.Talk
import app.score.companion.model.Inside
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import java.time.ZoneId
import java.util.TimeZone
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Cards with calls, tasks with a time, and agents that aren't in the room, on the screen. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class JoinedTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val nav = Nav()
    private val zone = TimeZone.getDefault()

    @Before
    fun here() = TimeZone.setDefault(TimeZone.getTimeZone(ZoneId.of("UTC")))

    @After
    fun back() = TimeZone.setDefault(zone)

    private fun show(inside: Inside = MadeUp.inside) = compose.setContent { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
    private fun go(what: Nav.() -> Unit) = compose.runOnIdle { nav.what() }.also { compose.waitForIdle() }
    private fun inRoom(message: Message) =
        MadeUp.inside.copy(talks = mapOf(MadeUp.room to Talk().newest(Messages(listOf(message), null, 5))))

    @Test
    fun `a card with calls shows each of them, whose words they are, and where it is answered`() {
        show(MadeUp.inside.copy(waiting = listOf(MadeUp.mails)))
        go { over(SheetKind.NEEDS) }
        for (call in MadeUp.mails.list!!.calls) {
            val name = call.names.single()
            // The subject, the sender and the question of one mail belong together, and to no other.
            compose.onNode(hasText(name.what) and hasText(name.who!!) and hasText(name.day!!) and hasText("Gmail asks:")).assertExists()
        }
        compose.onNodeWithText("Gmail asks this itself. The words are its own.").assertExists()
        compose.onAllNodesWithText("No longer waits").assertCountEquals(1)
        compose.onNodeWithText("Answer it in Score on the web.").assertExists()
    }

    @Test
    fun `a task says when it starts, whole, and what it waits for only once`() {
        show()
        compose.onNode(hasText("Tasks") and isSelectable()).performClick()
        compose.onNodeWithText("Tomorrow 9:00", substring = true).assertExists()
        compose.onNodeWithText("After T-3, not before 4 Jan 9:00", substring = true).assertExists()
        compose.onNodeWithText("Starts after", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Needs you 2").performClick()
        compose.onNodeWithText("It was due yesterday 9:00. Score couldn’t start it then.", substring = true).assertExists()
    }

    @Test
    fun `a task says what it needs, and what holds the work it waits for`() {
        show(MadeUp.inside.copy(tasks = listOf(MadeUp.gaveOut, MadeUp.half)))
        compose.onNode(hasText("Tasks") and isSelectable()).performClick()
        compose.onNodeWithText("Doing 1").performClick()
        compose.onNodeWithText("Waits for T-7, which needs you.", substring = true).assertExists()
        compose.onNodeWithText("Waits for work it gave out", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Needs you 1").performClick()
        compose.onNode(hasText("Partly done") and hasText("Two of three folders are moved.")).assertExists()
    }

    @Test
    fun `what waits shows all that can be done about it, also for a kind this app doesn't know`() {
        show(MadeUp.inside.copy(waiting = listOf(MadeUp.waits(MadeUp.partly, "Two of three folders are moved."), MadeUp.waits(MadeUp.odd, "It rains."))))
        go { over(SheetKind.NEEDS) }
        compose.onNode(hasText("Move the notes\nTwo of three folders are moved.") and hasText("You can choose: Try again · Ask for a change · Give to another agent · Leave it")).assertExists()
        compose.onNode(hasText("It offers: Wait · Take a coat") and hasText("You can choose: Dance") and hasText("Answer it in Score on the web.")).assertExists()
    }

    @Test
    fun `a result says first what its agent wrote about the work, once, or that it wrote nothing`() {
        fun outcome(said: String?, result: Message?) = MadeUp.outcome.copy(task = MadeUp.outcome.task.run { TaskDetail(id, title, agentId, chatId, doneAt, result, said) })
        val message = Message("r", "builder", "2026-12-25T18:40:00Z", false, listOf(TextPart("All of it is moved. Good night.")))
        var inside by mutableStateOf(MadeUp.inside.copy(outcome = outcome("Nine folders are moved.", message)))
        compose.setContent { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
        go { over(SheetKind.RESULT) }
        compose.onNodeWithText("Nine folders are moved.").assertExists()
        compose.onNodeWithText("All of it is moved. Good night.").assertExists()
        compose.runOnIdle { inside = inside.copy(outcome = outcome("All of it is moved.", message)) }
        compose.onAllNodesWithText("All of it is moved", substring = true).assertCountEquals(1)
        compose.runOnIdle { inside = inside.copy(outcome = outcome("It is done. Nothing was written about it.", null)) }
        compose.onNodeWithText("It is done. Nothing was written about it.").assertExists()
    }

    @Test
    fun `an agent that isn't in the room is added with one press, and then the line has no button`() {
        show(inRoom(MadeUp.outsider))
        go { chat(MadeUp.room) }
        compose.onNodeWithText("designer isn’t in this room.").assertExists()
        compose.onNodeWithText("Add designer").performClick()
        assertEquals("add r1 21 designer", pressed.byFinger.last())
    }

    @Test
    fun `while it is added and afterwards there is nothing to press`() {
        val words = "designer was added and has this message."
        val added = MadeUp.outsider.run { Message(id, agentId, at, writing, parts.dropLast(1) + OtherPart(words, OtherPart.Add("designer", "added"))) }
        val both = Messages(listOf(added.run { Message("22", agentId, at, writing, parts) }, MadeUp.outsider), null, 5)
        show(MadeUp.inside.copy(talks = mapOf(MadeUp.room to Talk().newest(both)), adding = setOf("21" to "designer")))
        go { chat(MadeUp.room) }
        compose.onNodeWithText("Adding…").assertExists()
        compose.onNodeWithText(words).assertExists()
        compose.onNodeWithText("Add designer").assertDoesNotExist()
    }
}
