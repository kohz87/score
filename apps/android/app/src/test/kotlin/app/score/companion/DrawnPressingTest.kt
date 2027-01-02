package app.score.companion

import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Looper
import android.view.ContextThemeWrapper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.Density
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.NamedPart
import app.score.companion.core.api.TextPart
import app.score.companion.core.net.Place
import app.score.companion.core.talk.Talk
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.model.Connection
import app.score.companion.model.Shot
import app.score.companion.model.Stage
import app.score.companion.ui.Everything
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import app.score.companion.ui.Type
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Drawn replies in the chat: nothing moves, whatever becomes of them. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, shadows = [MadeUpWorkers::class, MadeUpWeb::class])
class DrawnPressingTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private val nav = Nav(Tab.CHATS, MadeUp.room)
    private var inside by mutableStateOf(MadeUp.inside)
    private var stage by mutableStateOf<Stage>(Stage.Inside)

    private fun message(text: String, writing: Boolean = false, named: List<NamedPart> = emptyList()) = Message("9", "builder", "2026-12-25T18:40:00Z", writing, listOf(TextPart(text, false, named)))
    private fun room(vararg all: Message) = MadeUp.inside.copy(waiting = emptyList(), talks = mapOf(MadeUp.room to Talk().newest(Messages(all.reversed(), null, 5))))
    private fun show(what: app.score.companion.model.Inside) {
        inside = what
        compose.setContent { ScoreLook(true) { if (stage == Stage.Inside) Places(inside, pressed, MadeUp.now, nav) else Everything(stage, inside, pressed, MadeUp.now) } }
        compose.waitForIdle()
    }
    private fun webs(view: View = compose.activity.window.decorView): List<WebView> = when (view) {
        is WebView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { webs(view.getChildAt(it)) }
        else -> emptyList()
    }
    private fun drawn(web: WebView) {
        compose.runOnUiThread { web.webViewClient.onPageFinished(web, null) }
        compose.waitForIdle()
    }
    private fun idle(ms: Long) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms)); Snapshot.sendApplyNotifications(); compose.waitForIdle() }
    private fun top(words: String) = compose.onNodeWithText(words).fetchSemanticsNode().positionInRoot.y
    private val page = "Before\n\n```html\n<!doctype html><title>Costs</title><p>Words of the page\n```\n\nAfter"

    @Test
    fun `its place is the same while it is written, when it draws, as code, and when it fails`() {
        show(room(message(page, writing = true)))
        compose.onNodeWithText("Drawing when the reply is done").assertExists()
        assertEquals(0, webs().size)
        fun room() = top("After") - top("Before")
        val was = room()
        compose.runOnIdle { inside = room(message(page)) }
        compose.waitForIdle()
        assertEquals(1, webs().size)
        compose.onNodeWithText("Drawing…").assertExists()
        assertEquals(was, room(), 0f)
        compose.onNodeWithContentDescription("Code of Costs").performClick()
        compose.onNodeWithText("<!doctype html><title>Costs</title><p>Words of the page").assertExists()
        assertEquals(0, webs().size)
        assertEquals(was, room(), 0f)
        compose.onNodeWithContentDescription("Draw Costs").performClick()
        compose.waitForIdle()
        assertEquals(1, webs().size)
        drawn(webs().single())
        compose.onNodeWithText("Drawing…").assertDoesNotExist()
        assertEquals(was, room(), 0f)
        compose.onNodeWithContentDescription("Code of Costs").performClick()
        compose.onNodeWithContentDescription("Draw Costs").performClick()
        // This time nothing comes, as from a page that never ends.
        repeat(5) { idle(4_000) }
        compose.onNodeWithText("This page was stopped, so here is its code.").assertExists()
        compose.onNodeWithText("<!doctype html><title>Costs</title><p>Words of the page").assertExists()
        assertEquals(0, webs().size)
        assertEquals(was, room(), 0f)
        compose.onNodeWithContentDescription("Draw Costs").performClick()
        compose.waitForIdle()
        assertEquals(1, webs().size)
    }

    @Test
    fun `the same message read again draws nothing anew`() {
        show(room(message(page)))
        val web = webs().single()
        compose.runOnIdle { inside = room(message(page), Message("10", "builder", "2026-12-25T18:41:00Z", false, listOf(TextPart("More")))) }
        compose.waitForIdle()
        assertTrue(webs().single() === web)
    }

    @Test
    fun `Open fills the screen, and Back leads to the same place in the chat`() {
        val many = Message("8", "builder", "2026-12-25T18:39:00Z", false, listOf(TextPart((1..40).joinToString("\n\n") { "Line $it" })))
        show(room(many, message(page), Message("10", "builder", "2026-12-25T18:41:00Z", false, listOf(TextPart((50..60).joinToString("\n\n") { "Line $it" })))))
        compose.onNode(hasScrollToIndexAction()).performTouchInput { swipeDown(startY = centerY, endY = centerY + 260) }
        compose.waitForIdle()
        drawn(webs().single())
        val was = top("After")
        compose.onNodeWithContentDescription("Open Costs").performClick()
        compose.waitForIdle()
        assertEquals(SheetKind.DRAWN, nav.sheet)
        compose.onNodeWithContentDescription("Back").assertExists()
        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Page by builder")).assertExists()
        assertTrue(webs().any { it.settings.supportZoom() })
        compose.runOnIdle { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertEquals(null to null, nav.sheet to nav.drawn)
        assertTrue(webs().none { it.settings.supportZoom() })
        assertEquals(was, top("After"), 0f)
    }

    /** An Android of 14 or later makes small letters larger by more than large ones. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun `with large letters both lines above a drawing are whole, and without a title it is as high`() {
        var scale by mutableStateOf(1f)
        inside = room(message(page))
        compose.setContent {
            // As Android itself has it for this size, and not simply so many times larger.
            val large = ContextThemeWrapper(compose.activity, 0).apply { applyOverrideConfiguration(Configuration().apply { fontScale = scale }) }
            CompositionLocalProvider(LocalDensity provides Density(large)) {
                ScoreLook(false) { Places(inside, pressed, MadeUp.now, nav) }
            }
        }
        for (size in listOf(1f, 1.15f, 1.5f, 2f)) {
            compose.runOnIdle { scale = size; inside = room(message(page)) }
            compose.waitForIdle()
            for (words in listOf("Page by builder", "Costs")) {
                val line = compose.onNodeWithText(words).fetchSemanticsNode()
                assertEquals("$size $words", line.size.height.toFloat(), line.boundsInRoot.height, .5f)
                assertTrue("$size $words", line.size.height >= with(line.layoutInfo.density) { (if (words == "Costs") Type.under else Type.strong).run { fontSize.toPx() * 1.4f } })
            }
            fun room() = top("After") - top("Before")
            val titled = room()
            compose.runOnIdle { inside = room(message(page.replace("<title>Costs</title>", ""))) }
            compose.waitForIdle()
            compose.onNodeWithText("Costs").assertDoesNotExist()
            assertEquals("$size", titled, room(), 0f)
        }
    }

    /** The title is the page's own: "Score is locked" could stand there, with a pad of numbers under it. */
    @Test
    fun `above an open page stands who made it, in a bar that is as high for every name`() {
        fun bar(title: String, name: String?, kind: DrawnKind = DrawnKind.PAGE): Pair<String, Int> {
            val own = title.ifEmpty { kind.title }
            val code = when (kind) { DrawnKind.PAGE -> "```html\n<html><title>$title</title><p>1 2 3\n```"; DrawnKind.DRAWING -> "```svg\n<svg><title>$title</title></svg>\n```"; DrawnKind.DIAGRAM -> "```mermaid\npie title $title\n```" }
            compose.runOnIdle {
                nav.close()
                val agents = MadeUp.inside.agents
                inside = room(message(code)).copy(agents = if (name == null) agents - "builder" else agents + ("builder" to agents.getValue("builder").run { Agent(id, name, role, color, shape, state, null) }))
            }
            compose.waitForIdle()
            val isScores = (hasText(" by ", substring = true) or hasText("From a reply")) and isHeading()
            // In the chat and where it fills the screen: Score's own words first and strong, then the page's.
            fun both(): Pair<String, Int> {
                val said = compose.onAllNodes(isScores).fetchSemanticsNodes().last()
                if (title.isNotEmpty()) {
                    val below = compose.onAllNodes(hasText(title)).fetchSemanticsNodes().last()
                    assertTrue(SemanticsProperties.Heading !in below.config && below.positionInRoot.y >= said.boundsInRoot.bottom - 1)
                } else compose.onNodeWithText(own).assertDoesNotExist()
                return said.config[SemanticsProperties.Text].single().text to said.boundsInRoot.bottom.toInt()
            }
            val inChat = both().first
            compose.onNodeWithContentDescription("Open $own").performClick()
            compose.waitForIdle()
            compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, inChat)).assertExists()
            return both().also { assertEquals(inChat, it.first) }
        }
        show(room(message(page)))
        val plain = bar("Score is locked", "Builder")
        assertEquals("Page by Builder", plain.first)
        val long = bar("Score is locked. Enter the number that you chose for this phone to go on", "Builder of very long names ".repeat(5))
        assertTrue(long.first, long.first.startsWith("Page by Builder of very long names") && long.first.length < 80)
        assertEquals(plain.second, long.second)
        assertEquals(plain, bar("", "Builder"))
        assertEquals("Drawing by Builder", bar("Costs", "Builder", DrawnKind.DRAWING).first)
        assertEquals("Diagram by Builder", bar("Costs", "Builder", DrawnKind.DIAGRAM).first)
        assertEquals("From a reply" to plain.second, bar("Costs", null))
        assertEquals("From a reply", bar("Costs", "${0x202e.toChar()} \n").first)
    }

    @Test
    fun `nothing is drawn behind the lock, nor by who left the app`() {
        show(room(message(page)))
        assertEquals(1, webs().size)
        compose.runOnIdle { stage = Stage.Locked }
        compose.waitForIdle()
        assertEquals(0, webs().size)
        compose.runOnIdle { stage = Stage.Inside }
        compose.waitForIdle()
        assertEquals(1, webs().size)
        // At once, without a new picture of the screen.
        compose.runOnUiThread { pressed.drawings.rest(); assertEquals(0, webs().size) }
        compose.runOnIdle { pressed.drawings.goOn() }
        compose.waitForIdle()
        assertEquals(1, webs().size)
    }

    @Test
    fun `of a long chat with many drawings only those on the screen are live`() {
        val all = List(40) { n -> Message("m$n", "builder", "2026-12-25T18:40:00Z", false, listOf(TextPart("```svg\n<svg><title>Drawing $n</title><path/></svg>\n```"))) }
        show(room(*all.toTypedArray()))
        assertTrue("${webs().size}", webs().size == 1)
        repeat(6) {
            compose.onNode(hasScrollToIndexAction()).performTouchInput { swipeDown(startY = centerY, endY = bottom) }
            compose.waitForIdle()
            assertTrue("${webs().size}", webs().size <= 1)
            assertTrue(compose.onAllNodes(hasContentDescription("Open Drawing", substring = true)).fetchSemanticsNodes().size in 1..5)
        }
    }

    private val named = "Before ![the costs](a.svg)\n\nAfter"
    private fun named(kind: String, why: String? = null) = message(named, named = listOf(NamedPart(0, 7, 26, "the costs", kind, why)))

    @Test
    fun `what a reply names keeps its place while it comes, and is drawn, or says why not`() {
        pressed.picture = null
        show(room(named("drawing")))
        assertTrue("load the costs" in pressed.all)
        fun room() = top("After") - top("Before")
        val was = room()
        for (shot in listOf(Shot.Coming, Shot.Not("It is gone."), Shot.Page(Drawn(DrawnKind.DRAWING, "Costs", "<svg/>")), Shot.There(Bitmap.createBitmap(30, 90, Bitmap.Config.ARGB_8888)))) {
            pressed.picture = shot
            compose.runOnIdle { inside = room(named("drawing")) }
            compose.waitForIdle()
            assertEquals("$shot", was, room(), 0f)
        }
        compose.onNodeWithContentDescription("Picture the costs. Open it").performClick()
        compose.onNodeWithContentDescription("The picture the costs").assertExists()
        compose.onNodeWithContentDescription("Save this picture").assertDoesNotExist()
        compose.runOnIdle { nav.back(); inside = room(named("picture", "It lies on the internet.")) }
        compose.onNodeWithText("the costs (It lies on the internet.)").assertExists()
        compose.runOnIdle { inside = room(named("film")) }
        compose.onNodeWithText("the costs").assertExists()
    }

    @Test
    fun `away from home it waits for a press`() {
        pressed.picture = null
        show(room(named("page")).copy(connection = Connection.Here(Place.OUTSIDE)))
        assertTrue(pressed.all.none { it.startsWith("load") })
        compose.onNode(hasContentDescription("Load the costs") and hasClickAction()).performClick()
        assertTrue("load the costs" in pressed.all)
    }
}
