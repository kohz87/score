package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.About
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.Question
import app.score.companion.core.api.UnknownWaiting
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.api.Approval
import app.score.companion.core.keep.Way
import app.score.companion.core.told.Ledger
import app.score.companion.model.CameFor
import app.score.companion.model.Inside
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.noticeIdOf
import app.score.companion.ui.BANNER_MS
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import app.score.companion.ui.bannerWords
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** While the app is open, something that begins to wait is told at the top of every place. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class BannerTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private var nav by mutableStateOf(Nav())
    private var inside by mutableStateOf(shown())
    private var size by mutableStateOf(DpSize(360.dp, 700.dp))
    private var letters by mutableStateOf(1f)

    private fun shown(hides: Boolean = false, way: Way = Way.AT_ONCE) = MadeUp.inside.copy(way = way, device = MadeUp.inside.device!!.run { app.score.companion.core.api.Device(id, name, linkedAt, approves, settings.copy(hideDetails = hides)) })
    private val pages = listOf(Page(PageKind.THIS_PHONE), Page(PageKind.REPORTS, Page.WEEK), Page(PageKind.AGENTS), Page(PageKind.AGENT, "builder"), Page(PageKind.MODEL, "builder"))
    private fun Inside.with(vararg all: WaitingItem) = copy(waiting = all.toList(), fresh = all.map(::noticeIdOf).toSet())
    private val asks = Question("q", "designer", "Which photo do you like?", "r2", listOf("The mountain"))
    private val push = MadeUp.push

    private fun show() = compose.setContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) { ScoreLook(true) { Box(Modifier.requiredSize(size)) { Places(inside, pressed, MadeUp.now, nav) } } }
    }
    private fun change(what: () -> Unit) { compose.runOnIdle(what); compose.waitForIdle() }
    /** What TalkBack reads aloud by itself; null: there is no banner. */
    private fun region() = compose.onAllNodes(SemanticsMatcher("the banner") { it.config.getOrNull(SemanticsProperties.ContentDescription)?.singleOrNull()?.let { said -> said == bannerWords(inside.arrived, inside).toList().filterNotNull().joinToString(". ") } == true }).fetchSemanticsNodes().singleOrNull()
    private fun isThere() = compose.onAllNodes(SemanticsMatcher("its x") { it.config.getOrNull(SemanticsProperties.ContentDescription) == listOf("Put this away") }).fetchSemanticsNodes().isNotEmpty()
    private fun isRead() = region()?.config?.getOrNull(SemanticsProperties.LiveRegion) == LiveRegionMode.Polite

    @Test
    fun `it says who needs what in every place, by every way of being told, and never says yes`() {
        show()
        assertFalse(isThere())
        val all = listOf<() -> Nav>({ Nav() }, { Nav(Tab.CHATS) }, { Nav(Tab.TASKS) }, { Nav(Tab.YOU) }, { Nav(Tab.CHATS, MadeUp.room) }, { Nav(isNew = true) }, { Nav(task = "t1") }, { Nav(Tab.YOU, sheet = SheetKind.QUIET) }) +
            pages.map { page -> { Nav(Tab.YOU, page = page) } } + { Nav(Tab.YOU, page = Page(PageKind.AGENTS), sheet = SheetKind.PAUSE_ALL) }
        for (way in Way.entries) for (place in all) {
            change { nav = place(); inside = shown(way = way).with(push) }
            assertTrue("$way ${nav.shown}", isThere())
            assertEquals("Push the release branch?. builder asks", region()!!.config[SemanticsProperties.ContentDescription].single())
            assertTrue(compose.onAllNodes(SemanticsMatcher("a yes") { it.config.getOrNull(SemanticsProperties.Text)?.any { t -> t.text == "Approve" } == true }).fetchSemanticsNodes().isEmpty())
            change { inside = shown(way = way) }
            assertFalse(isThere())
        }
        assertTrue(pressed.byFinger.none { it.startsWith("approve") })
    }

    @Test
    fun `Look opens the bell at the newest of them, and the x puts it away`() {
        inside = shown().with(asks, push).copy(fresh = linkedSetOf(noticeIdOf(push), noticeIdOf(asks)))
        show()
        compose.onNodeWithText("Look").assertHeightIsAtLeast(48.dp).performClick()
        assertEquals("look approval:a", pressed.all.last { it.startsWith("look") })
        compose.onNodeWithContentDescription("Put this away").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp).performClick()
        assertEquals("saw new", pressed.all.last())
    }

    @Test
    fun `from every page under You, Look opens the bell over it, and Back leads to the page again`() {
        show()
        for (page in pages) {
            change { nav = Nav(Tab.YOU, page = page); inside = shown().copy(you = MadeUpYou.inside.you).with(push) }
            compose.onNodeWithText("Look").performClick()
            assertEquals("look approval:a", pressed.all.last { it.startsWith("look") })
            change { inside = inside.copy(fresh = emptySet(), cameFor = CameFor(noticeIdOf(push), Ledger.WAITS, About("other", "x"), java.time.Instant.EPOCH)) }
            assertEquals(SheetKind.NEEDS to page, nav.sheet to nav.page)
            compose.onNodeWithText("Push the release branch", substring = true).assertExists()
            change { inside = inside.copy(cameFor = null); compose.activity.onBackPressedDispatcher.onBackPressed() }
            assertEquals(null to page, nav.sheet to nav.page)
        }
    }

    @Test
    fun `the question before Pause all stays open under it`() {
        nav = Nav(Tab.YOU, page = Page(PageKind.AGENTS), sheet = SheetKind.PAUSE_ALL)
        inside = shown().with(push)
        show()
        assertTrue(isThere())
        compose.onAllNodesWithText("Look").assertCountEquals(0)
        compose.onNodeWithText("Pause all").performClick()
        assertEquals("pause all", pressed.byFinger.last())
    }

    @Test
    fun `a task that came last is what Look opens, and its card stands first in the bell`() {
        val task = OtherWaiting("needs:st_1", "A task of builder waits for you.", null, OtherWaiting.About("Move the notes"))
        inside = shown().copy(waiting = listOf(asks, push, task), fresh = linkedSetOf(noticeIdOf(task), noticeIdOf(asks)))
        show()
        compose.onNodeWithText("Look").performClick()
        assertEquals("look ${noticeIdOf(task)}", pressed.all.last { it.startsWith("look") })
        change { inside = inside.copy(fresh = emptySet(), cameFor = CameFor(noticeIdOf(task), Ledger.WAITS, About("other", "x"), java.time.Instant.EPOCH)) }
        val top = { words: String -> compose.onNodeWithText(words, substring = true).fetchSemanticsNode().boundsInRoot.top }
        assertTrue(top("A task of builder waits") < top("Push the release branch"))
        assertTrue(top("A task of builder waits") < top("Which photo do you like"))
    }

    @Test
    fun `over an open sheet it only says it, so nothing that was chosen there is lost`() {
        nav = Nav(task = "t1", sheet = SheetKind.WHEN)
        inside = shown().with(push)
        show()
        assertTrue(isThere())
        compose.onAllNodesWithText("Look").assertCountEquals(0)
        change { nav = Nav(task = "t1") }
        compose.onNodeWithText("Look").assertExists()
    }

    @Test
    fun `it leaves after eight seconds, and one more gives both their time`() {
        inside = shown().with(push)
        show()
        compose.mainClock.advanceTimeBy(BANNER_MS - 1_000)
        change { inside = shown().with(push, asks) }
        compose.mainClock.advanceTimeBy(BANNER_MS - 1_000)
        assertTrue("saw new" !in pressed.all)
        compose.mainClock.advanceTimeBy(1_100)
        assertTrue("saw new" in pressed.all)
    }

    @Test
    fun `several are one banner with their number, and TalkBack hears of each once`() {
        inside = shown().with(push)
        show()
        assertTrue(isRead())
        change { inside = shown().with(push, asks) }
        assertEquals("2 new things need you", region()!!.config[SemanticsProperties.ContentDescription].single())
        assertTrue(isRead())
        // One was answered elsewhere: the words change, and nothing is read aloud again.
        change { inside = shown().with(asks) }
        assertEquals("Which photo do you like?. designer asks", region()!!.config[SemanticsProperties.ContentDescription].single())
        assertFalse(isRead())
        change { inside = inside.copy(waiting = emptyList()) }
        assertFalse(isThere())
    }

    @Test
    fun `in the open bell the card is there already`() {
        nav = Nav(sheet = SheetKind.NEEDS)
        show()
        change { inside = shown().with(push) }
        assertFalse(isThere())
        assertEquals("saw new", pressed.all.last())
    }

    @Test
    fun `with hidden details it says only that something waits`() {
        val secret = Regex("Push|release|builder|photo|designer|notes")
        val all = listOf(push, asks, OtherWaiting("o", "A task of builder waits for you.", null, OtherWaiting.About("Move the notes")), UnknownWaiting("u"))
        for (one in all) assertEquals("Something waits in Score" to null, bannerWords(listOf(one), shown(hides = true)))
        // Before Score said what the person wishes, it counts as hidden.
        for (one in all) assertEquals("Something waits in Score" to null, bannerWords(listOf(one), Inside()))
        assertFalse(secret.containsMatchIn(bannerWords(all, shown(hides = true)).toString()))
        assertEquals("A task of builder waits for you." to "Move the notes", bannerWords(all.subList(2, 3), shown()))
    }

    private val box: Rect get() = compose.onNodeWithText("Look").fetchSemanticsNode().boundsInRoot

    @Test
    fun `it never lies over the field that is typed in, with large letters and on its side too, and moves nothing`() {
        val long = MadeUp.push.run { Approval(id, agentId, agentName, "Send the long letter about the garden to everybody on the list of the club?", command, lines, chatId, null, at) }
        show()
        var there = 0
        for (place in listOf<() -> Nav>({ Nav(isNew = true) }, { Nav(Tab.CHATS, MadeUp.room) }, { Nav() })) for (scale in listOf(1f, 1.5f, 2f)) for (window in listOf(DpSize(320.dp, 569.dp), DpSize(360.dp, 300.dp), DpSize(740.dp, 160.dp), DpSize(320.dp, 100.dp))) {
            change { size = window; letters = scale; nav = place(); inside = shown() }
            val field = compose.onAllNodes(hasSetTextAction())[0]
            field.requestFocus()
            compose.waitForIdle()
            val before = field.fetchSemanticsNode().boundsInRoot
            change { inside = shown().with(long) }
            assertEquals("moved", before, field.fetchSemanticsNode().boundsInRoot)
            if (!isThere() || before.isEmpty) continue
            there += 1
            // The banner's edge is up to 14 dp under its button.
            val end = box.bottom + with(compose.density) { 4.dp.toPx() }
            assertTrue("${nav.shown} $scale $window: $end over $before", end <= before.top)
        }
        assertTrue("$there", there >= 18)
    }

    @Test
    fun `what lies under it doesn't count as read`() {
        nav = Nav(task = "t6")
        val starting = MadeUp.starting(2)
        inside = shown().with(asks).copy(outcome = app.score.companion.model.Outcome.There("t6", starting), starting = app.score.companion.core.answer.StartReview.of(starting.starting!!))
        show()
        compose.waitForIdle()
        assertTrue(pressed.sawStart.isEmpty())
        change { inside = inside.copy(fresh = emptySet()) }
        assertTrue(pressed.sawStart.isNotEmpty())
    }
}
