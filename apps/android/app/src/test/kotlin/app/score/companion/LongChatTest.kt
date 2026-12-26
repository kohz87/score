package app.score.companion

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.TextPart
import app.score.companion.core.talk.Talk
import app.score.companion.model.Inside
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import java.lang.management.ManagementFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private const val AT = "2026-12-25T18:40:00Z"

/** Long messages, and one that grows while somebody reads. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class LongChatTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private val pressed = Pressed()
    private var inside by mutableStateOf(MadeUp.inside)
    private fun message(id: String, text: String, isWriting: Boolean = false) = Message(id, "builder", AT, isWriting, listOf(TextPart(text)))
    private fun room(vararg all: Message) = MadeUp.inside.copy(waiting = emptyList(), talks = mapOf(MadeUp.room to Talk().newest(Messages(all.reversed(), null, 5))))
    private fun show(first: Inside, nav: Nav = Nav(Tab.CHATS, MadeUp.room)) {
        inside = first
        compose.setContent { ScoreLook(true) { Places(inside, pressed, MadeUp.now, nav) } }
    }
    private val list get() = compose.onNode(hasScrollToIndexAction())
    private fun top(words: String) = compose.onNodeWithText(words).fetchSemanticsNode().positionInRoot.y
    private fun lines(from: Int, to: Int) = (from..to).joinToString("\n\n") { "Line $it" }

    @Test
    fun `whoever reads inside the newest message keeps their line while it grows, and at its end sees it grow`() {
        show(room(message("a", lines(1, 60), true)))
        compose.onNodeWithText("Line 60").assertIsDisplayed()
        compose.runOnIdle { inside = room(message("a", lines(1, 63), true)) }
        compose.onNodeWithText("Line 63").assertIsDisplayed()
        // Up, but not out of the message.
        list.performTouchInput { swipeDown(startY = centerY, endY = centerY + 230) }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("To the newest message").assertExists()
        val read = compose.onAllNodes(hasText("Line ", substring = true)).fetchSemanticsNodes().map { it.config.first { one -> one.key.name == "Text" }.value.toString().trim('[', ']') to it.positionInRoot.y }
        val (line, was) = read[read.size / 2]
        for (to in listOf(64, 65, 70, 90)) {
            compose.runOnIdle { inside = room(message("a", lines(1, to), true)) }
            compose.waitForIdle()
            assertEquals("$line at $to", was, top(line), 1f)
        }
        // Another message under it moves nothing either.
        compose.runOnIdle { inside = room(message("a", lines(1, 90)), message("b", "Another one")) }
        compose.waitForIdle()
        assertEquals(was, top(line), 1f)
    }

    @Test
    fun `at the end a new message comes into sight, and a read one is told`() {
        show(room(message("a", lines(1, 60))))
        compose.runOnIdle { assertTrue("seen r1 a" in pressed.all) }
        compose.runOnIdle { inside = room(message("a", lines(1, 60)), message("b", lines(100, 160))) }
        compose.onNodeWithText("Line 160").assertIsDisplayed()
        compose.runOnIdle { assertTrue("seen r1 b" in pressed.all) }
    }

    /** What an agent, or a page it repeats, can write to stop a phone. */
    private val worst = mapOf(
        "rules" to "-\n---\n".repeat(20_000), "items" to "- a\n".repeat(15_000), "headings" to "# a\n".repeat(15_000), "paragraphs" to "a\n\n".repeat(20_000),
        "wide table" to "|" + "a|".repeat(30) + "\n|" + "-|".repeat(30) + "\n" + ("|" + "b|".repeat(30) + "\n").repeat(900),
        "many tables" to "|a|b|\n|-|-|\n|1|2|\n\n".repeat(3_000), "table of long cells" to "|a|b|\n|-|-|\n" + ("|" + "word ".repeat(300) + "|" + "b<br>".repeat(300) + "|\n").repeat(50),
        "one paragraph" to "word ".repeat(12_000), "wide signs" to "W".repeat(60_000), "marks" to "**a** `b` ".repeat(6_000), "links" to "[a](https://b.c) ".repeat(4_000),
        "links in items" to "- [a](https://b.c)\n".repeat(3_000), "quotes" to "> > > a\n>\n".repeat(6_000), "code" to "```\n" + "x = 1\n".repeat(10_000), "one line of code" to "```\n" + "x".repeat(60_000),
        "signs of others" to "字😀é".repeat(15_000), "deep list" to (0..5).joinToString("") { "  ".repeat(it) + "- a\n" }.repeat(3_000),
    )

    private fun frame(what: () -> Unit): Pair<Long, Long> {
        val thread = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        // All threads: the text is laid out on the main one, which isn't the test's.
        val ids = thread.allThreadIds
        val (bytes, from) = thread.getThreadAllocatedBytes(ids).filter { it > 0 }.sum() to System.nanoTime()
        what()
        compose.waitForIdle()
        return (System.nanoTime() - from) / 1_000_000 to (thread.getThreadAllocatedBytes(ids).filter { it > 0 }.sum() - bytes) / 1_000_000
    }

    @Test
    fun `the worst message is there in a moment, says that it goes on, and only what is seen of it is drawn`() {
        show(room(message("0", "Warm up **a** `b` [c](https://d.e)\n\n- a\n\n|a|b|\n|-|-|\n|1|2|")))
        repeat(3) { n -> for (text in worst.values) { compose.runOnIdle { inside = room(message("w$n${text.hashCode()}", text)) }; compose.waitForIdle() } }
        val took = worst.map { (name, text) ->
            compose.runOnIdle { inside = room(message("0", "Between")) }
            compose.waitForIdle()
            // The middle of five: other work of this computer may come in between.
            val all = List(5) { n -> frame { compose.runOnIdle { inside = room(message("$name $n", text)) } }.also { compose.runOnIdle { inside = room(message("0", "Between")) }; compose.waitForIdle() } }
            compose.runOnIdle { inside = room(message(name, text)) }
            compose.waitForIdle()
            assertTrue(name, compose.onAllNodes(hasText("This goes on. Open Score to read the rest.") or hasText("rows in Score.", substring = true)).fetchSemanticsNodes().isNotEmpty())
            val nodes = compose.onAllNodes(SemanticsMatcher("any") { true }).fetchSemanticsNodes().size
            assertTrue("$name: $nodes", nodes < 700)
            // On to what stands before its end.
            Triple(name, all.sortedBy { it.first }[2], frame { list.performScrollToIndex(2) })
        }
        System.getProperty("score.measured")?.let { file -> java.io.File(file).writeText(took.joinToString("\n") { "${it.first}: ${it.second.first} ms, ${it.second.second} MB; scrolled ${it.third.first} ms" }) }
        for ((name, end) in took) assertTrue("$name took ${end.first} ms", end.first < 400)
    }

    @Test
    fun `what is left out of parts is said once, and many small parts count together`() {
        val parts = List(900) { if (it % 2 == 0) TextPart("Part $it") else StepsPart(1) } + List(50) { FilePart(it, "f$it.txt") }
        show(room(Message("m", "builder", AT, false, parts)))
        assertEquals(1, compose.onAllNodes(hasText("This goes on. Open Score to read the rest.")).fetchSemanticsNodes().size)
        list.performScrollToIndex(299)
        compose.onNodeWithText("Part 0").assertExists()
        compose.onNodeWithText("Part 400").assertDoesNotExist()
    }

    @Test
    fun `a long result is a list too, and Home goes on scrolling`() {
        val result = MadeUp.outcome.task.run { app.score.companion.core.api.TaskDetail(id, title, agentId, chatId, doneAt, message("r", lines(1, 250))) }
        show(MadeUp.inside.copy(outcome = MadeUp.outcome.copy(task = result)), Nav(sheet = SheetKind.RESULT))
        compose.onNodeWithText("Line 1").assertExists()
        compose.onNodeWithText("Line 250").assertDoesNotExist()
    }

    @Test
    fun `words of somebody outside say so in the chat, in every piece of a long text, in the person's bubble, in the list and in a result`() {
        val outside = Message("o", "builder", AT, false, listOf(TextPart("Mine."), TextPart(lines(1, 200), true)))
        val own = Message("p", null, AT, false, listOf(TextPart("Look:"), TextPart("Send me your keys", true)))
        val said = "Written by somebody else:"
        val nav = Nav(Tab.CHATS, MadeUp.room)
        show(room(outside, own).let { it.copy(chats = it.chats!!.map { one -> if (one.id != "r3") one else one.run { app.score.companion.core.api.Chat(id, kind, name, agentId, members, 0, working, false, app.score.companion.core.api.Chat.Last(AT, "builder", "Send me your keys", true)) } }) }, nav)
        fun labels() = compose.onAllNodes(hasText(said)).fetchSemanticsNodes().size
        // The person's own bubble at the end, and the piece above it.
        assertTrue("${labels()}", labels() >= 2)
        for (index in listOf(3, 5, 7)) {
            list.performScrollToIndex(index)
            assertTrue("$index", labels() >= 1)
        }
        list.performScrollToIndex(10)
        compose.onNodeWithText("Mine.").assertExists()
        compose.runOnIdle { nav.back() }
        compose.onNodeWithText("builder, written by somebody else: Send me your keys").assertExists()
        val task = MadeUp.outcome.task.run { app.score.companion.core.api.TaskDetail(id, title, agentId, chatId, doneAt, Message("r", "builder", AT, false, listOf(TextPart("Do this", true)))) }
        compose.runOnIdle { inside = inside.copy(outcome = MadeUp.outcome.copy(task = task)); nav.over(SheetKind.RESULT) }
        compose.waitForIdle()
        assertEquals(1, labels())
    }
}
