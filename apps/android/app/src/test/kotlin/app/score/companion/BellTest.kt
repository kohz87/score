package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.Review
import app.score.companion.core.api.About
import app.score.companion.core.api.Approval
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.keep.Way
import app.score.companion.model.CameFor
import app.score.companion.model.Inside
import app.score.companion.model.TellState
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The bell: what a card shows, when its yes can be pressed, and where a notification leads. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class BellTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val nav = Nav()
    private var inside by mutableStateOf(MadeUp.inside)

    private fun show(vararg all: WaitingItem, change: Inside.() -> Inside = { this }) {
        inside = MadeUp.inside.copy(waiting = all.toList(), reviews = Review.all(all.filterIsInstance<Approval>(), emptyMap())).change()
        compose.setContent { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
    }
    private fun open() = compose.runOnIdle { nav.over(SheetKind.NEEDS) }.also { compose.waitForIdle() }
    /** What the screen has reported as seen goes into the review, as the model does it. */
    private fun take() = compose.runOnIdle {
        inside = inside.copy(reviews = inside.reviews.mapValues { (id, one) -> pressed.saw.filter { it.first == id }.fold(one) { all, (_, now) -> all.saw(now) } })
    }.also { compose.waitForIdle() }

    @Test
    fun `an approval stands there whole, and yes and no are two buttons`() {
        show(MadeUp.push)
        open()
        take()
        for (words in listOf("Push the release branch?", "git push origin release", "Asked in Release 2.4", "It sends something to another computer."))
            compose.onNode(hasText(words)).assertExists()
        compose.onNodeWithText("until", substring = true).assertExists()
        compose.onNodeWithText("Approve").assertIsEnabled().assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Refuse").assertHeightIsAtLeast(48.dp).performClick()
        assertEquals(listOf("approve a", "refuse a"), pressed.byFinger)
        compose.onAllNodesWithText("Always", substring = true).fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
    }

    @Test
    fun `a time of another day has its day`() {
        val on = { at: String, until: String -> MadeUp.signed(MadeUp.push.run { Approval("$at$until", agentId, agentName, title, command, lines, chatId, null, at, until) }) }
        show(on("2026-12-25T09:10:00Z", "2026-12-26T09:20:00Z"), on("2026-12-24T09:30:00Z", "2027-01-02T09:40:00Z"))
        open()
        fun clock(at: String) = app.score.companion.ui.clock(Instant.parse(at))
        compose.onNodeWithText("asked at ${clock("2026-12-25T09:10:00Z")} · until 26 Dec, ${clock("2026-12-26T09:20:00Z")}", substring = true).assertExists()
        compose.onNodeWithText("asked on 24 Dec, ${clock("2026-12-24T09:30:00Z")} · until 2 Jan 2027, ${clock("2027-01-02T09:40:00Z")}", substring = true).assertExists()
    }

    @Test
    fun `what only Score's pages can answer says where`() {
        show(OtherWaiting("sign-in:mail:x", "Sign in again to Mail.", null, where = "Sign in again in Score, under Connectors."), OtherWaiting("code:c", "Code waits for your approval.", null))
        open()
        compose.onNodeWithText("Sign in again in Score, under Connectors.", substring = true).assertExists()
        assertEquals(1, compose.onAllNodesWithText("Answer it in Score on the web.", substring = true).fetchSemanticsNodes().size)
    }

    @Test
    fun `a long list can be allowed only when its end was on the screen, and all is ticked at first`() {
        val long = MadeUp.signed(MadeUp.mails.run { Approval("l", agentId, agentName, title, command, lines, chatId, app.score.companion.core.api.Calls("server", "Gmail", "trash_thread", List(30) { n -> list!!.calls[0].run { app.score.companion.core.api.Calls.Call(n, true, names, args, shown, said) } }, list!!.yes), at) })
        show(long)
        open()
        take()
        assertFalse(inside.reviews.getValue("l").isRead)
        compose.onNodeWithText("Allow 30").assertIsNotEnabled()
        compose.onNodeWithText("Read all of it first. Then you can say yes.").assertExists()
        for (n in 0 until 30) compose.onAllNodes(isToggleable())[n].performScrollTo().assertIsOn()
        compose.onNodeWithText("Allow 30").performScrollTo()
        take()
        compose.onNodeWithText("Allow 30").assertIsEnabled()
        compose.onAllNodes(isToggleable())[3].performScrollTo().performClick()
        assertEquals("tick l 3 false", pressed.byFinger.last())
    }

    @Test
    fun `what the phone can't show as it is can only be refused there`() {
        val hidden = MadeUp.signed(MadeUp.push.run { Approval(id, agentId, agentName, title, "git push\u202E origin", lines, chatId, null, at) })
        val other = MadeUp.push.run { Approval("b", agentId, agentName, title, command, lines, chatId, null, at, null, "0".repeat(64)) }
        val there = MadeUp.signed(MadeUp.push.run { Approval("d", agentId, agentName, title, command, lines, chatId, null, at) }, "Score’s own sentence.")
        show(hidden, other, there)
        open()
        compose.onAllNodesWithText("Approve").fetchSemanticsNodes().let { assertTrue(it.isEmpty()) }
        assertEquals(2, compose.onAllNodesWithText("This phone can’t show all of it as it is. Answer it in Score on the web.").fetchSemanticsNodes().size)
        compose.onNodeWithText("Score’s own sentence.").assertExists()
        assertEquals(3, compose.onAllNodesWithText("Refuse").fetchSemanticsNodes().size)
    }

    @Test
    fun `while the list is open what is new comes after what was seen`() {
        val old = MadeUp.push
        val new = MadeUp.signed(MadeUp.push.run { Approval("z", agentId, agentName, "A newer one", command, lines, chatId, null, "2026-12-25T19:00:00Z") })
        show(old)
        open()
        compose.runOnIdle { inside = inside.copy(waiting = listOf(new, old), reviews = Review.all(listOf(new, old), inside.reviews)) }
        fun top(words: String) = compose.onNodeWithText(words).fetchSemanticsNode().positionInRoot.y
        assertTrue(top("Push the release branch?") < top("A newer one"))
        compose.runOnIdle { nav.close() }
        open()
        assertTrue(top("Push the release branch?") > top("A newer one"))
    }

    @Test
    fun `a notification opens the bell at its card, a chat, or a result`() {
        val at = Instant.parse("2026-12-25T19:43:00Z")
        show(MadeUp.push) { copy(cameFor = CameFor("approval:a", "waits", About("approval", "a"), at)) }
        compose.waitForIdle()
        assertEquals(SheetKind.NEEDS, nav.sheet)
        assertTrue(pressed.arrivals > 0)
        compose.runOnIdle { inside = inside.copy(cameFor = CameFor("message:1", "message", About("chat", "r1"), at)) }
        compose.waitForIdle()
        assertEquals(MadeUp.room, nav.chat)
        compose.runOnIdle { inside = inside.copy(cameFor = CameFor("done:t1", "done", About("task", "t1"), at)) }
        compose.waitForIdle()
        assertEquals(null to "t1", nav.sheet to nav.task)
        assertEquals("t1", pressed.shown?.task)
    }

    @Test
    fun `one that was answered meanwhile says so, but only after Score was asked`() {
        val at = Instant.parse("2026-12-25T19:43:00Z")
        show { copy(cameFor = CameFor("approval:a", "waits", About("approval", "a"), at), waitingAt = at.minusSeconds(5)) }
        compose.waitForIdle()
        assertTrue(pressed.all.none { it.startsWith("say") })
        compose.runOnIdle { inside = inside.copy(waitingAt = at.plusSeconds(1)) }
        compose.waitForIdle()
        assertEquals("say This was answered already.", pressed.all.last { it.startsWith("say") })
    }

    @Test
    fun `being told is asked for once, and each way says what it costs`() {
        show { copy(way = null) }
        compose.onNodeWithText("No").performClick()
        assertEquals("tell NOT", pressed.all.last { it.startsWith("tell") })
        compose.onNodeWithText("Choose").performClick()
        compose.waitForIdle()
        assertEquals(SheetKind.TELL, nav.sheet)
        for (words in listOf("At once", "Now and then", "Not on this phone")) compose.onNodeWithText(words).assertExists()
        compose.onNodeWithText("Now and then").performClick()
        assertTrue("tell NOW_AND_THEN" in pressed.all)
        compose.runOnIdle { inside = inside.copy(way = Way.AT_ONCE, tell = TellState(mayShow = false, isHeldBack = true)) }
        compose.onNodeWithText("This phone doesn’t show notifications of Score", substring = true).assertExists()
        compose.onNodeWithText("Open the list").assertExists()
    }
}
