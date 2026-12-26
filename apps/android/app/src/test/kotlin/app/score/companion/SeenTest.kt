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
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.StartReview
import app.score.companion.core.answer.startDigestOf
import app.score.companion.core.api.About
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.StartCard
import app.score.companion.core.api.TaskDetail
import app.score.companion.model.CameFor
import app.score.companion.model.Outcome
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.Presses
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import java.time.Instant
import kotlin.random.Random
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A yes is possible only when every line of the card was on the screen, on the real sheet with a real finger. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class SeenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val nav = Nav()
    private var inside by mutableStateOf(MadeUp.inside)
    private var size by mutableStateOf(DpSize(320.dp, 460.dp))
    private var letters by mutableStateOf(1f)

    /** The model's part: what was seen goes into the review, and what stands there needs no jump any more. */
    private val presses = object : Presses by Pressed() {
        override fun saw(approvalId: String, now: Glimpse) {
            inside = inside.copy(reviews = inside.reviews + (approvalId to inside.reviews.getValue(approvalId).saw(now)))
        }
        override fun sawStart(taskId: String, now: Glimpse) { inside = inside.copy(starting = inside.starting!!.saw(now)) }
        override fun arrived() { inside = inside.copy(cameFor = null) }
    }

    private fun card(id: String, at: String, command: String, calls: Int = 0) = MadeUp.signed(Approval(
        id, "builder", "builder", "Card $id", command, listOf("The line under $id"), "r1",
        if (calls == 0) null else Calls("score", "Gmail", "trash", List(calls) { n -> Calls.Call(n, true, listOf(Calls.Name("Mail $id$n", "Shop $id$n")), shown = "{$id$n}\n".repeat(1 + n * 9).trim()) }, Calls.Yes("Ask $id", "Once $id", "choice: $id")), at,
    ))
    private fun long(id: String, lines: Int = 60) = List(lines) { "echo $id $it" }.joinToString("\n")

    private fun show(vararg all: Approval, cameFor: CameFor? = null) {
        inside = MadeUp.inside.copy(waiting = all.toList(), reviews = Review.all(all.toList(), emptyMap()), cameFor = cameFor)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) {
                ScoreLook(true) { Box(Modifier.requiredSize(size)) { Places(inside, presses, MadeUp.now, nav) } }
            }
        }
        if (cameFor == null) compose.runOnIdle { nav.over(SheetKind.NEEDS) }
        compose.waitForIdle()
    }

    private fun yes(card: Approval) = inside.reviews.getValue(card.id).yes(card)

    /** One stroke that ends without a push, so that nothing runs on. `each`: after every place the list stood at. */
    private fun drag(by: Float, each: () -> Unit = {}) {
        val list = compose.onNode(hasScrollAction() and SemanticsMatcher("up and down") { SemanticsProperties.VerticalScrollAxisRange in it.config })
        list.performTouchInput { down(center) }
        for (step in listOf(if (by < 0) -20f else 20f, by)) {
            list.performTouchInput { moveBy(Offset(0f, step)) }
            compose.waitForIdle()
            each()
        }
        list.performTouchInput { cancel() }
        compose.waitForIdle()
        each()
    }

    @Test
    fun `in by the older one's notification and a little up, the newer one is not read`() {
        val newer = card("newer", "2026-12-25T19:00:00Z", long("newer"))
        val older = card("older", "2026-12-25T18:00:00Z", long("older"))
        show(newer, older, cameFor = CameFor("approval:older", "waits", About("approval", "older"), Instant.parse("2026-12-25T19:43:00Z")))
        assertNull(inside.cameFor)
        compose.onNodeWithText("Card older").assertExists()
        drag(100f)
        assertNull("The newer card's top was never there", yes(newer))
        // Up to its top it is read: its end was there first.
        repeat(40) { drag(250f) }
        assertNotNull(yes(newer))
        assertNull(yes(older))
        repeat(60) { drag(-250f) }
        assertNotNull(yes(older))
    }

    @Test
    fun `a card that stood there only for the moment before the list jumped away is not read`() {
        val short = card("short", "2026-12-25T19:00:00Z", "echo short")
        val older = card("older", "2026-12-25T18:00:00Z", long("older"))
        show(short, older, cameFor = CameFor("approval:older", "waits", About("approval", "older"), Instant.parse("2026-12-25T19:43:00Z")))
        assertNull(inside.cameFor)
        assertNull("Nobody could read it in one picture", yes(short))
        repeat(4) { drag(250f) }
        assertNotNull(yes(short))
    }

    private fun texts(): List<SemanticsNode> = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true).fetchSemanticsNodes()

    /** The lines of this card that stand whole on the screen now, and all it has: by the text and the number of the line. */
    private fun lines(card: Approval): Pair<Set<String>, Set<String>> {
        val (there, all) = mutableSetOf<String>() to mutableSetOf<String>()
        for (node in texts()) {
            val text = node.config[SemanticsProperties.Text].joinToString("")
            if (!text.contains(card.id)) continue
            val out = mutableListOf<TextLayoutResult>()
            node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(out)
            val (place, seen) = node.positionInWindow to node.boundsInWindow
            for (n in 0 until out.single().lineCount) {
                val name = "${text.hashCode()} $n"
                all += name
                if (seen.height > 0 && place.y + out[0].getLineTop(n) >= seen.top - 1 && place.y + out[0].getLineBottom(n) <= seen.bottom + 1) there += name
            }
        }
        return there to all
    }

    @Test
    fun `however the list is moved, turned and changed, a yes comes only after every line`() {
        var (yeses, noes) = 0 to 0
        val random = Random(20261226)
        fun new(id: String, at: String) = card(id, at, if (random.nextInt(3) == 0) "" else long(id, 1 + random.nextInt(30)), random.nextInt(4))
        var cards = listOf(new("one", "2026-12-25T19:00:00Z"), new("two", "2026-12-25T18:00:00Z"))
        var seen = mapOf<String, Set<String>>()
        show(*cards.toTypedArray())
        fun look() {
            for (card in cards) {
                val (there, all) = lines(card)
                val now = seen[card.digest].orEmpty() + there
                seen = seen + (card.digest to now)
                if (yes(card) == null) noes += 1 else {
                    yeses += 1
                    assertTrue("${card.id}: ${(all - now).size} of ${all.size} lines were never there", now.containsAll(all))
                }
            }
        }
        look()
        repeat(160) {
            when (random.nextInt(24)) {
                0 -> { compose.runOnIdle { size = DpSize(size.height, size.width); seen = emptyMap() } }
                1 -> { compose.runOnIdle { letters = if (letters == 1f) 1.3f else 1f; seen = emptyMap() } }
                2 -> compose.runOnIdle {
                    cards = listOf(new("one", "2026-12-25T19:00:00Z"), cards[1])
                    inside = inside.copy(waiting = cards, reviews = Review.all(cards, inside.reviews))
                }
                3 -> compose.runOnIdle { inside = inside.copy(cameFor = CameFor("approval:two", "waits", About("approval", "two"), Instant.now())) }
                in 4..9 -> drag(random.nextInt(40, 700).toFloat(), ::look)
                else -> drag(-random.nextInt(40, 700).toFloat(), ::look)
            }
            compose.waitForIdle()
            look()
        }
        assertTrue("$yeses $noes", minOf(yeses, noes) > 20)
    }

    @Test
    fun `work is started only after every line of what its agent gets, and nothing counts under a sheet`() {
        val card = MadeUp.starting(3).starting!!.run {
            fun with(digest: String) = StartCard(id, key, title, agentId, agentName, chatName, changedAt, kind, why, at, late, rule, after, folders, parts.dropLast(1) + StartCard.Part("note", null, "", long("it"), true, true), digest)
            with(startDigestOf(with("")))
        }
        val task = MadeUp.starting(3).run { TaskDetail(id, title, agentId, null, null, null, starting = card, key = key, column = column, changedAt = changedAt, need = need, moves = moves, edits = edits) }
        fun yes() = inside.starting!!.yes(card, true)
        nav.task(task.id)
        nav.over(SheetKind.NEEDS)
        inside = MadeUp.inside.copy(waiting = emptyList(), outcome = Outcome.Reading(task.id)).withTask(task)
        compose.setContent { ScoreLook(true) { Box(Modifier.requiredSize(size)) { Places(inside, presses, MadeUp.now, nav) } } }
        compose.waitForIdle()
        assertTrue("It lies under the sheet", inside.starting!!.read.isEmpty())
        compose.runOnIdle { nav.close() }
        compose.waitForIdle()
        assertTrue("Then it is there, though nothing moved", inside.starting!!.read.isNotEmpty())
        // All before the long piece and its first lines, then straight to the buttons and a little up: its end was there, its middle never.
        for (n in listOf(0, 1, 2, 3, 5)) compose.onNode(hasScrollToIndexAction()).performScrollToIndex(n)
        drag(100f)
        assertTrue(inside.starting!!.read.getValue(3).run { stretches.any { it.second == height } })
        assertNull(yes())
        compose.onNodeWithText("Start now").assertIsNotEnabled()
        repeat(60) { drag(250f) }
        assertNotNull(yes())
        // Another card in the same place is read anew.
        compose.runOnIdle { inside = inside.copy(starting = StartReview.of(card, StartReview("t6", "older", 4))) }
        assertNull(yes())
        repeat(60) { drag(-250f) }
        assertNotNull(yes())
    }

    @Test
    fun `sending an answer moves no words, so what was read stays read`() {
        val card = card("mails", "2026-12-25T19:00:00Z", "", 3)
        show(card)
        repeat(30) { drag(-250f) }
        assertNotNull(yes(card))
        compose.runOnIdle { inside = inside.copy(answering = setOf("mails")) }
        compose.waitForIdle()
        assertNotNull(yes(card))
        compose.onNodeWithText("Sending your answer…").performScrollTo()
    }
}
