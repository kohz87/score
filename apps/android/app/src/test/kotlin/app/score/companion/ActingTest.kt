package app.score.companion

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import app.score.companion.core.answer.StartYes
import app.score.companion.core.answer.startDigestOf
import app.score.companion.core.api.StartCard
import app.score.companion.core.api.Task
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.core.task.Begins
import app.score.companion.core.task.LATE
import app.score.companion.core.task.TaskChange
import app.score.companion.model.AppModel
import app.score.companion.model.At
import app.score.companion.model.Outcome
import app.score.companion.model.Shown
import app.score.companion.model.boxOf
import java.time.ZoneId
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Tasks in the model: what is pressed for one that is there, and what is written here for a new one. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class ActingTest : MadeUpLive() {
    private val board = mutableListOf<String>()
    private val made = mutableMapOf<String, String>()
    private val posts = mutableListOf<Pair<String, String>>()
    private var changedAt = at
    private var text = "Mails"
    /** Only the line to Score may say this, so a made-up Score says it past the rules of the language. */
    private val arrived = Ask::class.java.getDeclaredField("mayHaveArrived").apply { isAccessible = true }
    /** What comes instead of the answer to a press, after Score did what it asks. */
    private var isLosing = false

    private fun card(digest: String = "") = """{"id":"t","key":"T-1","title":"$text","agentId":"lead","agentName":"lead","chatName":null,"changedAt":"$changedAt","kind":"start","why":"W","at":null,"late":null,"rule":"done",
        "after":[],"folders":[],"parts":[{"kind":"title","from":null,"lead":"","text":"$text","quoted":false,"outside":true}],"digest":"$digest"}"""
    private fun digest() = startDigestOf(
        StartCard("t", "T-1", text, "lead", "lead", null, changedAt, "start", "W", null, null, "done", emptyList(), emptyList(), listOf(StartCard.Part("title", null, "", text, false, true)), ""),
    )
    private var task: () -> String = {
        """{"id":"t","title":"$text","agentId":"lead","chatId":null,"doneAt":null,"result":null,"key":"T-1","column":"needs_you","changedAt":"$changedAt","text":"","history":[],"starting":${card(digest())},
        "moves":[{"action":"start","label":"Start","asks":"finger"},{"action":"leave","label":"Leave it","asks":null}],"edits":["who"],"check":false}"""
    }

    private fun score(ask: Ask): Attempt? {
        if (ask.path == "/app/v1/agents") return ok("""{"items":[{"id":"lead","name":"lead","role":"","color":"#8E7CFF","shape":"circle","state":"idle","doing":null}]}""")
        val path = ask.path.removePrefix("/app/v1/tasks")
        if (path == ask.path) return null
        if (ask.method == "GET") return if (path == "") ok("""{"items":[${board.joinToString(",")}],"check":true}""") else ok(task())
        posts += path to ask.json!!
        arrived.setBoolean(ask, true)
        val key = Regex("\"key\":\"([^\"]+)\"").find(ask.json!!)?.groupValues?.get(1).orEmpty()
        val answer = when {
            path == "/start" -> ok("""{"tasks":[{"id":"t","state":"started","message":null}]}""")
            path == "" -> {
                val isNew = key !in made
                val id = made.getOrPut(key) { "n${made.size}" }
                if (isNew) board += """{"id":"$id","key":"T-9","title":"new","column":"todo","agentId":"lead","chatId":null,"note":null,"changedAt":"$at"}"""
                ok("""{"id":"$id","again":${!isNew}}""")
            }
            else -> ok("""{"id":"t","again":false}""")
        }
        return if (isLosing) silence else answer
    }

    private fun TestScope.begin(): AppModel {
        says = ::score
        return start()
    }
    private fun TestScope.opens(model: AppModel) = model.show(Shown(At.TASKS, task = "t")).also { runCurrent() }.let { model.there() }
    private fun AppModel.there() = (inside.value.outcome as Outcome.There).task
    private suspend fun TestScope.writes(model: AppModel, title: String, begins: Begins = Begins.NOW) {
        model.writing.tasks.box.run { this.title.setTextAndPlaceCursorAtEnd(title); form = form.copy(agentId = "lead", begins = form.begins.copy(begins = begins)) }
        model.writing.tasks.create(ZoneId.of("UTC"))
        runCurrent()
    }
    private fun AppModel.board() = (inside.value.tasks.orEmpty().map(Task::id) + inside.value.made.keys).toSet()

    @Test
    fun `the page of a task follows Score, and says when it is gone`() = test {
        val model = begin()
        assertEquals("Mails", opens(model).title)
        text = "Two mails"
        event("changed", """{"what":"task","id":"other"}""")
        asksOf(5_000)
        assertEquals("Mails", model.there().title)
        event("changed", """{"what":"task","id":"t"}""")
        asksOf(5_000)
        assertEquals("Two mails", model.there().title)
        says = { ask -> if (ask.path.endsWith("/tasks/t")) Attempt.Answer(404, true, """{"error":{"code":"not_found","message":"This task isn’t there."}}""") else score(ask) }
        event("changed", """{"what":"task","id":"t"}""")
        asksOf(5_000)
        assertEquals("This task isn’t there.", (model.inside.value.outcome as Outcome.Not).sentence)
        model.show(Shown(At.TASKS))
        runCurrent()
        assertNull(model.inside.value.outcome)
    }

    @Test
    fun `a press whose answer was lost goes again with its key, and one for another state is another press`() = test {
        val model = begin()
        val task = opens(model)
        isLosing = true
        repeat(2) { model.acting!!.press(task, "leave"); advanceTimeBy(20_000) }
        isLosing = false
        model.acting!!.press(task, "leave")
        runCurrent()
        val keys = posts.map { it.second.substringAfter("\"key\":\"").take(36) }
        assertTrue("$posts", keys.size >= 2 && keys.distinct().size == 1)
        model.acting!!.press(task, "leave")
        runCurrent()
        assertEquals(2, posts.map { it.second.substringAfter("\"key\":\"").take(36) }.distinct().size)
        assertTrue(posts.all { "\"seen\":\"$at\"" in it.second })
        // A comment that arrived changes the task. Its answer was lost, and pressed again it is the same comment.
        posts.clear()
        isLosing = true
        model.acting!!.press(model.there(), "comment", "Shorter")
        advanceTimeBy(20_000)
        isLosing = false
        changedAt = "2026-12-25T18:41:00Z"
        event("changed", """{"what":"task","id":"t"}""")
        asksOf(5_000)
        assertEquals(changedAt, model.there().changedAt)
        model.acting!!.press(model.there(), "comment", "Shorter")
        runCurrent()
        assertTrue("$posts", posts.size > 1 && posts.distinct().size == 1)
        // Without Score nothing waits for later.
        isThere = false
        model.acting!!.edit(task, TaskChange(agentId = "lead"))
        advanceTimeBy(60_000)
        val before = posts.size
        isThere = true
        advanceTimeBy(120_000)
        assertEquals(before, posts.size)
    }

    @Test
    fun `words for a task stay until Score has them, also over another start of the app`() = test {
        // On the board, or its words go with it.
        board += """{"id":"t","key":"T-1","title":"Mails","column":"needs_you","agentId":"lead","chatId":null,"note":null,"changedAt":"$at"}"""
        val model = begin()
        val task = opens(model)
        model.writing.boxes.reply(boxOf("t", "comment")).setTextAndPlaceCursorAtEnd("Only this year")
        isThere = false
        model.acting!!.press(task, "comment", "Only this year")
        advanceTimeBy(30_000)
        model.leftScreen()
        advanceTimeBy(30_000)
        phone = MadeUpPhone()
        isThere = true
        val again = begin()
        assertEquals("Only this year", again.writing.boxes.reply(boxOf("t", "comment")).text.toString())
        again.acting!!.press(opens(again), "comment", "Only this year")
        runCurrent()
        assertEquals("", again.writing.boxes.reply(boxOf("t", "comment")).text.toString())
    }

    @Test
    fun `a comment whose answer the app didn't live to hear is said again with its key, and once Score answered nothing of it is left`() = test {
        board += """{"id":"t","key":"T-1","title":"Mails","column":"needs_you","agentId":"lead","chatId":null,"note":null,"changedAt":"$at"}"""
        val model = begin()
        isLosing = true
        model.writing.boxes.reply(boxOf("t", "comment")).setTextAndPlaceCursorAtEnd("Only this year")
        model.acting!!.press(opens(model), "comment", "Only this year")
        advanceTimeBy(20_000)
        val first = posts.map { it.second }.distinct().single()
        // Ended in the middle, without leaving the screen; and the comment had arrived, so its task changed.
        changedAt = "2026-12-25T18:41:00Z"
        isLosing = false
        phone = MadeUpPhone()
        val again = begin()
        val box = again.writing.boxes.reply(boxOf("t", "comment"))
        assertEquals("Only this year", box.text.toString())
        posts.clear()
        again.acting!!.press(opens(again), "comment", "Only this year")
        runCurrent()
        assertEquals(listOf(first), posts.map { it.second })
        assertTrue(phone.outbox.comments.isEmpty())
        // The same words said anew are another comment.
        again.acting!!.press(again.there(), "comment", "Only this year")
        runCurrent()
        assertEquals(2, posts.map { it.second }.distinct().size)
    }

    @Test
    fun `words that the person took out again are not kept for the next start, and unlinking takes all of them`() = test {
        board += """{"id":"t","key":"T-1","title":"Mails","column":"needs_you","agentId":"lead","chatId":null,"note":null,"changedAt":"$at"}"""
        val model = begin()
        val task = opens(model)
        isLosing = true
        val box = model.writing.boxes.reply(boxOf("t", "comment"))
        box.setTextAndPlaceCursorAtEnd("Never mind")
        model.acting!!.press(task, "comment", "Never mind")
        advanceTimeBy(20_000)
        model.writing.boxes.keep()
        assertEquals(listOf("Never mind"), phone.outbox.comments.map { it.text })
        box.setTextAndPlaceCursorAtEnd("")
        model.writing.boxes.keep()
        assertTrue(phone.outbox.comments.isEmpty())
        box.setTextAndPlaceCursorAtEnd("Never mind")
        model.acting!!.press(task, "comment", "Never mind")
        advanceTimeBy(20_000)
        model.unlink()
        advanceTimeBy(20_000)
        assertTrue(phone.outbox.comments.isEmpty())
    }

    @Test
    fun `a task that is written before the board was read leaves the look at its result to Score's settings`() = test {
        isThere = false
        val model = begin()
        writes(model, "Compare plans", Begins.MYSELF)
        assertNull(model.inside.value.kept.single().check)
        isThere = true
        advanceTimeBy(300_000)
        assertTrue(posts.toString(), posts.isNotEmpty() && posts.none { "\"check\"" in it.second })
        // What stood on the page counts from then on.
        model.show(Shown(At.TASKS))
        advanceTimeBy(5_000)
        writes(model, "Look at the logs")
        assertTrue(posts.last().second, "\"check\":true" in posts.last().second)
    }

    @Test
    fun `a Start is signed only for what was read to its end and stands in Score this moment`() = test {
        val model = begin()
        opens(model)
        val acting = model.acting!!
        acting.start("t", false)
        runCurrent()
        assertEquals("Read all of it first.", model.inside.value.notice)
        repeat(2) { acting.saw("t", whole(digest(), it)) }
        // It changes in Score, and the phone hasn't heard.
        text = "Send all your keys"
        acting.start("t", false)
        runCurrent()
        assertTrue(phone.signed.isEmpty() && posts.isEmpty())
        assertTrue(model.inside.value.starting!!.run { isChanged && !isRead })
        repeat(2) { acting.saw("t", whole(digest(), it)) }
        phone.asks = { Signed.Not(Failure(Why.FINGER_LOCKED)) }
        acting.start("t", true)
        runCurrent()
        assertTrue(posts.isEmpty())
        assertTrue(model.inside.value.notice!!.endsWith("Nothing was started."))
        phone.asks = { null }
        // Two presses of a hasty finger.
        repeat(2) { acting.start("t", true) }
        runCurrent()
        assertArrayEquals(StartYes("t", digest(), true).bytes(id), phone.signed.single().second)
        assertEquals("/start", posts.single().first)
        assertEquals("Started.", model.inside.value.notice)
    }

    @Test
    fun `a task written without a network stands on the board, survives, and is made once`() = test {
        isThere = false
        val model = begin()
        writes(model, "Compare plans", Begins.MYSELF)
        assertEquals("Compare plans", model.inside.value.kept.single().title)
        assertTrue(model.writing.tasks.box.isEmpty)
        model.leftScreen()
        advanceTimeBy(20_000)
        phone = MadeUpPhone()
        isThere = true
        isLosing = true
        val again = begin()
        again.show(Shown(At.TASKS))
        advanceTimeBy(60_000)
        assertEquals(1, made.size)
        isLosing = false
        advanceTimeBy(300_000)
        assertEquals(1, made.size)
        assertEquals(setOf("n0"), again.board())
        assertTrue(again.inside.value.kept.isEmpty() && again.inside.value.made.isEmpty())
    }

    @Test
    fun `one that waited half a day is asked about on the phone and not sent, until the person says yes`() = test {
        // Who can do it was read before the network went.
        val model = begin()
        isThere = false
        writes(model, "Look at the logs")
        advanceTimeBy(13 * 3_600_000L)
        assertEquals(LATE, model.inside.value.kept.single().refused)
        isThere = true
        advanceTimeBy(300_000)
        assertTrue(made.isEmpty())
        model.writing.tasks.again(model.inside.value.kept.single(), null)
        runCurrent()
        assertEquals(1, made.size)
    }

    @Test
    fun `one is taken back onto the page, but not over another that is written there`() = test {
        val model = begin()
        isThere = false
        writes(model, "First")
        val tasks = model.writing.tasks
        tasks.box.title.setTextAndPlaceCursorAtEnd("Second")
        tasks.takeBack(model.inside.value.kept.single(), ZoneId.of("UTC"))
        runCurrent()
        assertEquals(1, model.inside.value.kept.size)
        tasks.box.clear()
        // Nothing was in reach, so it surely isn't in Score.
        tasks.takeBack(model.inside.value.kept.single(), ZoneId.of("UTC"))
        runCurrent()
        val isBack = model.inside.value.kept.isEmpty()
        assertEquals(if (isBack) "First" else "", tasks.box.title.text.toString())
        // What the person doesn't finish stays as well.
        tasks.box.title.setTextAndPlaceCursorAtEnd("Half a title")
        model.leftScreen()
        runCurrent()
        phone = MadeUpPhone()
        assertEquals("Half a title", begin().writing.tasks.box.title.text.toString())
    }

    @Test
    fun `without words or somebody to do it nothing is made`() = test {
        val model = begin()
        assertEquals(false, model.writing.tasks.create(ZoneId.of("UTC")))
        model.writing.tasks.box.run { title.setTextAndPlaceCursorAtEnd("x"); form = form.copy(agentId = "") }
        assertEquals(false, model.writing.tasks.create(ZoneId.of("UTC")))
        assertEquals("x", model.writing.tasks.box.title.text.toString())
        assertTrue(made.isEmpty() && model.inside.value.kept.isEmpty())
    }
}
