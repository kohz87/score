package app.score.companion.core.contract

import app.score.companion.core.SoftApproval
import app.score.companion.core.SoftSealer
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.StartReview
import app.score.companion.core.answer.StartYes
import app.score.companion.core.answer.startDigestOf
import app.score.companion.core.answer.whyNotStarted
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.LinkCode
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.Signed
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.one
import app.score.companion.core.softIdentity
import app.score.companion.core.talk.Outbox
import app.score.companion.core.task.COLUMNS
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskChange
import app.score.companion.core.task.When
import app.score.companion.core.task.columnOf
import java.io.File
import java.time.Instant
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Tasks against the real door: Score makes, starts and ends them, and decides what a press may do. */
class TasksTest {
    companion object {
        private val started = lazy { RealScore() }
        private val score by started
        private val identity = softIdentity()
        private val finger = SoftApproval()
        private val code: LinkCode by lazy {
            val code = (readLinkCode(score.tell("code").jsonObject["code"]!!.jsonPrimitive.content) as Scanned.Good).code
            val end = runBlocking { Linker(identity, "x", finger, againMs = 50).link(code) { score.tell("confirm $it") } }
            check(end == null) { "$end" }
            code
        }
        private fun door(port: Int? = null) = Door(
            code.home.map { if (port == null) it else it.copy(port = port) }, null,
            { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, it.readMs)) }, againMs = 50,
        )
        private val api by lazy { ScoreApi(door()) }
        private val worker by lazy { idOf("worker") }
        private fun idOf(word: String) = score.tell(word).jsonObject["id"]!!.jsonPrimitive.content

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    @get:Rule
    val temporary = TemporaryFolder()

    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())
    private fun refusal(told: Told<*>) = (told as? Told.Refused)?.code ?: told.toString()
    private fun key() = UUID.randomUUID().toString()
    private fun written(title: String, begins: When = When(When.MYSELF), at: Long = System.currentTimeMillis()) =
        NewTask(key(), title, "As short as you can", worker, begins, check = true, at = at)
    private suspend fun made(title: String, begins: When = When(When.MYSELF)) = api.send(api.making(written(title, begins))).good().id.let { api.task(it).good() }
    private suspend fun press(task: TaskDetail, action: String, text: String? = null, key: String = key()) = api.act(task.id, key, action, task.changedAt, text)
    private suspend fun until(id: String, isIt: (TaskDetail) -> Boolean): TaskDetail {
        repeat(400) {
            api.task(id).good().let { if (isIt(it)) return it }
            delay(25)
        }
        throw AssertionError("It didn't happen: ${api.task(id)}")
    }

    @Test
    fun `from To do to Done and back, each press once and never by an old one`() = runBlocking {
        val first = made("Sum up the numbers")
        assertEquals(listOf("todo", "You start it", "As short as you can"), listOf(first.column, first.start?.words(java.time.LocalDateTime.now(), java.time.ZoneId.of("UTC")), first.text))
        assertEquals(listOf("start", "complete", "archive"), first.moves.map { it.action })
        assertTrue(first.check && first.canChange("who") && first.canChange("when"))
        val key = key()
        assertEquals(listOf(false, true), List(2) { press(first, "comment", "Only this year", key).good().again })
        val start = key()
        val seen = api.task(first.id).good()
        press(seen, "start", key = start).good()
        assertTrue(press(seen, "start", key = start).good().again)
        assertEquals("changed", refusal(press(seen, "start")))
        val ended = until(first.id) { it.column == "needs_you" || it.column == "done" }
        assertNotNull(ended.tookSec)
        assertEquals(1, begun().getValue(first.id))
        if (ended.column != "done") press(ended, "complete").good()
        val done = until(first.id) { it.column == "done" }
        // Its result has no file, which is another answer than that it has another result.
        assertEquals("not_found", refusal(api.taskFile(first.id, checkNotNull(done.result).id, 0)))
        assertEquals("changed", refusal(api.taskFile(first.id, "another one", 0)))
        assertTrue(done.history.any { it.text == "Only this year" })
        press(done, "reopen").good()
        val again = until(first.id) { it.column == "todo" }
        // Old presses of every kind, from cards that stood on the screen before.
        for (old in listOf(first, seen, ended, done)) for (move in old.moves) if (old.changedAt != again.changedAt && move.asks != "words") assertEquals(move.action, "changed", refusal(press(old, move.action)))
        press(again, "archive").good()
        assertTrue(api.tasks().good().items.none { it.id == first.id })
    }

    @Test
    fun `who and when are changed together or not at all`() = runBlocking {
        val task = made("Read the mails")
        val nine = Instant.now().plusSeconds(90_000).toString()
        assertEquals("changed", refusal(api.edit(task.id, key(), "2026-01-01T00:00:00.000Z", TaskChange(check = false))))
        assertTrue(api.edit(task.id, key(), task.changedAt, TaskChange("nobody-here", When(When.WAIT, nine, "UTC"), false)) is Told.Refused)
        assertTrue(api.task(task.id).good().run { check && start?.due == null })
        api.edit(task.id, key(), task.changedAt, TaskChange("helper", When(When.WAIT, nine, "UTC"), false)).good()
        val now = api.task(task.id).good()
        assertEquals(listOf("helper", false, Instant.parse(nine).epochSecond), listOf(now.agentId, now.check, now.start?.due?.epochSecond))
    }

    @Test
    fun `work that waits for a Start - the app makes the same digest, and the finger starts it once`() = runBlocking {
        val id = idOf("asked")
        val task = api.task(id).good()
        val card = checkNotNull(task.starting)
        assertEquals(card.digest, startDigestOf(card))
        assertNull(whyNotStarted(card))
        // A press without the finger does nothing.
        assertEquals("not_signed", refusal(press(task, "start")))
        val phone = api.hello().good().phone.id
        suspend fun signed(yes: StartYes) = (finger.sign(yes.bytes(phone)) as Signed.Good).signature
        val yes = checkNotNull((0..card.parts.size).fold(StartReview.of(card)) { review, n -> review.saw(Glimpse(card.digest, n, 0, 100, 300, 100, 20)) }.yes(card, false))
        assertEquals("not_signed", refusal(api.start(yes, signed(StartYes(id, yes.digest, true)))))
        val other = StartYes(id, "0".repeat(64), false)
        assertEquals("changed", api.start(other, signed(other)).good().tasks.single().state)
        assertEquals(0, begun().getValue(id))
        assertEquals("started", api.start(yes, signed(yes)).good().tasks.single().state)
        until(id) { it.column != "todo" && it.starting == null }
        assertTrue(api.start(yes, signed(yes)).good().tasks.single().state != "started")
        assertEquals(1, begun().getValue(id))
    }

    @Test
    fun `what came too late isn't made, and a new yes with the same key makes it once`() = runBlocking {
        val hours = 60 * 60 * 1_000L
        val late = written("Too late", When(), System.currentTimeMillis() - 12 * hours)
        val ask = api.making(late)
        assertEquals("too_late", refusal(api.send(ask)))
        // A phone whose clock is wrong counts by this one.
        assertEquals(System.currentTimeMillis().toDouble(), checkNotNull(ask.answeredAt).toDouble(), 60_000.0)
        val yes = late.copy(yesAt = System.currentTimeMillis())
        assertEquals(false, api.send(api.making(yes)).good().again)
        assertEquals(true, api.send(api.making(yes)).good().again)
        val passed = written("Its time passed", When(When.WAIT, Instant.now().minusSeconds(60).toString(), "UTC"))
        assertEquals("too_late", refusal(api.send(api.making(passed))))
        assertEquals(1, tasks().count { it.first == "Too late" })
        assertEquals(0, tasks().count { it.first == passed.title })
    }

    @Test
    fun `wherever the wire breaks and the app ends, each task is made once and started at most once, and the board shows all of them`() = runBlocking {
        val random = Random(20261226)
        val straight = code.home.first().port
        worker
        Cutting(straight).use { wire ->
            wire.budget = {
                if (random.nextInt(2) == 0) Long.MAX_VALUE to 900L + random.nextInt(700)
                else 1L + random.nextInt(5_000) to if (random.nextBoolean()) Long.MAX_VALUE else 1L + random.nextInt(5_000)
            }
            val folder = temporary.newFolder()
            val sealer = SoftSealer(random)
            fun starts() = runBlocking {
                Outbox(SealedFile(File(folder, "outbox"), sealer, 1_000_000), Vault(File(folder, "files")), System::currentTimeMillis, Dispatchers.IO).also { it.open() }
            }
            var outbox = starts()
            val all = List(Integer.getInteger("score.rounds", 40)) { written("cut $it", random.one(listOf(When(), When(When.MYSELF)))) }
            var unsure = 0
            for (task in all) {
                outbox.addTask(task)
                outbox.making.send(ScoreApi(door(wire.at))) { _, _ -> }
                unsure += outbox.tasks.value.count { it.mayHaveArrived }
                if (random.nextInt(3) == 0) outbox = starts()
            }
            wire.budget = { Long.MAX_VALUE to Long.MAX_VALUE }
            repeat(5) { outbox.making.send(ScoreApi(door(wire.at))) { _, _ -> } }
            assertEquals(emptyList<NewTask>(), outbox.tasks.value)
            assertTrue("the wire has to break in the middle", unsure > 3 && wire.cuts.get() > 5)
            assertEquals(all.map { it.title }.sorted(), tasks().map { it.first }.filter { it.startsWith("cut ") }.sorted())
        }
        assertTrue(begun().values.all { it <= 1 })
        val board = api.tasks().good().items
        val shown = COLUMNS.flatMap { (column, _) -> columnOf(board, column) }.map { it.id }
        val there = score.tell("tasks").jsonObject["tasks"]!!.jsonArray.map { it.jsonObject }.filter { it["status"]!!.jsonPrimitive.content != "archived" }.map { it["id"]!!.jsonPrimitive.content }
        assertEquals(there.sorted(), shown.sorted())
    }

    private fun tasks() = score.tell("tasks").jsonObject["tasks"]!!.jsonArray.map { it.jsonObject.run { getValue("title").jsonPrimitive.content to getValue("begun").jsonPrimitive.int } }
    private fun begun() = score.tell("tasks").jsonObject["tasks"]!!.jsonArray.associate { it.jsonObject.run { getValue("id").jsonPrimitive.content to getValue("begun").jsonPrimitive.int } }
}
