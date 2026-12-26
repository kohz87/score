package app.score.companion.core

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Address
import app.score.companion.core.net.Door
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Kept
import app.score.companion.core.talk.Outbox
import app.score.companion.core.task.COLUMNS
import app.score.companion.core.task.LATE
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.Press
import app.score.companion.core.task.PressKeys
import app.score.companion.core.task.TaskForm
import app.score.companion.core.task.When
import app.score.companion.core.task.columnOf
import java.io.File
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** A task written on the phone is made once, never late without a new yes, and never lost. */
class MakingTest {
    @get:Rule
    val temporary = TemporaryFolder()
    private var now = 1_800_000_000_000L
    private val hour = TimeUnit.HOURS.toMillis(1)

    private fun apiOf(score: MadeUpTasks) = ScoreApi(Door(listOf(Address("10.0.0.1", 1)), null, { score }, againMs = 0))
    private fun opened(folder: File) = Outbox(SealedFile(File(folder, "outbox"), SoftSealer(Random(1)), 1_000_000), Vault(File(folder, "files")), { now }, Dispatchers.Unconfined)
        .also { runBlocking { assertTrue(it.open()) } }

    private fun task(title: String, begins: When = When()) = NewTask(UUID.randomUUID().toString(), title, begins = begins, at = now)
    private fun at(ms: Long) = When(When.WAIT, Instant.ofEpochMilli(ms).toString(), "UTC")

    @Test
    fun `in whatever order things break, a task is made once and started once, never late and never after it was taken back`() = forAll(1_500) { random ->
        val folder = temporary.newFolder()
        // Score's clock may be before the phone's by days.
        val ahead = if (random.nextInt(3) == 0) random.nextLong(80 * hour) else 0
        val score = MadeUpTasks(random) { now + ahead }
        val api = apiOf(score)
        var outbox = opened(folder)
        val written = mutableMapOf<String, NewTask>()
        // The last moment the person said yes, and when it was to begin, kept apart from the app's own.
        val yes = mutableMapOf<String, Pair<Long, When>>()
        val takenBack = mutableSetOf<String>()
        val answered = mutableListOf<String>()
        suspend fun lives(what: suspend () -> Unit) = try { what() } catch (_: Died) { outbox = opened(folder) }
        fun waiting() = outbox.tasks.value
        repeat(random.nextInt(5, 30)) {
            runBlocking {
                when (random.nextInt(9)) {
                    0, 1 -> {
                        val begins = random.one(listOf(When(), When(When.MYSELF), at(now + random.nextLong(1, 40 * hour)), When(When.WAIT, after = listOf("t"), rule = "done")))
                        val one = task("n${written.size}", begins)
                        outbox.addTask(one)
                        written[one.key] = one
                        yes[one.key] = now to begins
                    }
                    2, 3, 4 -> lives { outbox.making.send(api) { task, _ -> answered += task.key } }
                    5 -> now += random.nextLong(20 * hour)
                    6 -> score.arrives()
                    7 -> waiting().filter { it.refused != null }.randomOrNull(random)?.let { one ->
                        val begins = if (random.nextBoolean()) at(now + 5 * hour) else null
                        outbox.making.yes(one.key, begins)
                        yes[one.key] = now to (begins ?: When())
                    }
                    else -> waiting().randomOrNull(random)?.let { one -> outbox.making.takeBack(one.key)?.let { takenBack += it.key } }
                }
            }
            for (one in score.made) {
                val (last, begins) = yes.getValue(one.key)
                val madeAt = one.madeAt - ahead
                assertFalse("made after it was taken back", one.key in takenBack)
                if (begins.kind != When.MYSELF && madeAt >= last) {
                    assertTrue("made late", madeAt < (begins.at?.let { Instant.parse(it).toEpochMilli() } ?: (last + 12 * hour)))
                }
                assertTrue("started twice", one.starts.size <= 1)
            }
            assertEquals("made twice", score.made.size, score.made.distinctBy { it.key }.size)
        }
        score.random = null
        runBlocking {
            outbox = opened(folder)
            assertNull(outbox.making.send(api) { task, _ -> answered += task.key })
        }
        // Each of them is in one place: in Score, taken back, or waiting here for a new yes.
        for (key in written.keys) {
            val places = listOf(score.made.any { it.key == key }, key in takenBack, waiting().any { it.key == key })
            assertEquals(places.toString(), 1, places.count { it })
        }
        assertTrue(waiting().all { it.isLate && it.refused != null })
        assertTrue(score.made.all { it.key in answered || it.key !in yes })
    }

    @Test
    fun `however presses are repeated, lost and held up, each is done once, and none on a task that moved on`() = forAll(1_500) { random ->
        val score = MadeUpTasks(null) { now }
        val api = apiOf(score)
        runBlocking { repeat(3) { assertTrue(api.send(api.making(task("n$it", When(When.MYSELF)))) is Told.Good) } }
        var shown = runBlocking { (api.tasks() as Told.Good).value.items }
        score.random = random
        val keys = PressKeys()
        // What the person saw when they pressed, and the start that they meant by it.
        val meant = mutableSetOf<Pair<String, String>>()
        // The words in the box of a comment stay until Score has them, however often they are sent.
        var words = 0
        val said = mutableSetOf<String>()
        repeat(random.nextInt(5, 40)) {
            runBlocking {
                try {
                    when (random.nextInt(8)) {
                        0 -> (api.tasks() as? Told.Good)?.let { shown = it.value.items }
                        1 -> score.arrives()
                        2 -> score.move(score.made.random(random), "todo")
                        3, 4 -> shown.find { it.id == "t0" }?.let { task ->
                            val now = keys.of(Press(task.id, "comment", task.changedAt, "words $words"))
                            val told = api.act(task.id, now.key, "comment", now.press.seen, now.press.text)
                            if (told is Told.Good) { said += "words $words"; words += 1; keys.answered(now.press) }
                        }
                        else -> shown.randomOrNull(random)?.let { task ->
                            val press = Press(task.id, if (task.column == "todo") "start" else random.one(listOf("stop", "complete")), task.changedAt)
                            if (press.action == "start") meant += task.id to task.changedAt
                            val told = api.act(task.id, keys.of(press).key, press.action, press.seen)
                            if (told is Told.Good || told is Told.Refused) keys.answered(press)
                        }
                    }
                } catch (_: Died) {
                    // The phone went out in the middle; the press is still open.
                }
                now += random.nextLong(1_000)
            }
            for (one in score.made) assertEquals("a comment twice", one.comments.distinct(), one.comments)
            assertTrue(score.made.flatMap { it.comments }.containsAll(said))
            for (one in score.made) assertTrue("more starts than presses", one.starts.size <= meant.count { it.first == one.id })
        }
        score.random = null
        val board = (runBlocking { api.tasks() } as Told.Good).value.items
        // What the board shows is what Score has: each task in its column, none twice, none missing.
        val columns = COLUMNS.associate { (column, _) -> column to columnOf(board, column).map { it.id }.toSet() }
        assertEquals(score.made.groupBy { it.column }.mapValues { (_, all) -> all.map { it.id }.toSet() }, columns.filterValues { it.isNotEmpty() })
    }

    @Test
    fun `without a network it is kept over a new start, and after twelve hours it asks`() = runBlocking {
        val folder = temporary.newFolder()
        val score = MadeUpTasks(null) { now }
        val outbox = opened(folder)
        val (soon, mine) = listOf(task("soon"), task("mine", When(When.MYSELF)))
        for (one in listOf(soon, mine)) outbox.addTask(one)
        now += 12 * hour
        val later = opened(folder)
        later.making.askAgain()
        assertEquals(listOf(LATE, null), later.tasks.value.map { it.refused })
        later.making.send(apiOf(score)) { _, _ -> }
        // What only the person starts can't be late.
        assertEquals(listOf("mine"), score.made.map { it.title })
        later.making.yes(soon.key)
        later.making.send(apiOf(score)) { _, _ -> }
        assertEquals(listOf("mine", "soon"), score.made.map { it.title })
        assertTrue(opened(folder).tasks.value.isEmpty())
    }

    @Test
    fun `a phone whose clock is days behind asks once more, and then its yes counts by Score's clock`() = runBlocking {
        val folder = temporary.newFolder()
        val behind = 49 * hour
        val score = MadeUpTasks(null) { now + behind }
        val outbox = opened(folder)
        val one = task("now")
        outbox.addTask(one)
        outbox.making.send(apiOf(score)) { _, _ -> }
        assertTrue(outbox.tasks.value.single().isLate)
        assertTrue(score.made.isEmpty())
        // Kept over a new start, and nothing goes without the yes.
        val later = opened(folder)
        later.making.send(apiOf(score)) { _, _ -> }
        assertTrue(score.made.isEmpty())
        later.making.yes(one.key)
        // The yes counts as long as any other, and no longer.
        assertEquals(Instant.ofEpochMilli(now + behind + 12 * hour).toString(), later.tasks.value.single().toRequest().notAfter)
        later.making.send(apiOf(score)) { _, _ -> }
        assertEquals(listOf("now"), score.made.map { it.title })
    }

    @Test
    fun `whether the result is looked at is sent only when somebody chose it or this phone knew`() {
        fun sent(check: Boolean?) = ScoreApi(Door(emptyList(), null, { error("") })).making(task("a").copy(check = check)).json!!
        assertFalse("check" in sent(null))
        assertTrue("\"check\":false" in sent(false))
        assertTrue("\"check\":true" in sent(true))
    }

    @Test
    fun `a time that has passed asks at once, and a yes means now or after the same tasks`() = runBlocking {
        val outbox = opened(temporary.newFolder())
        val alone = task("alone", at(now + hour))
        val both = task("both", at(now + hour).copy(after = listOf("t1"), rule = "ended"))
        for (one in listOf(alone, both)) outbox.addTask(one)
        now += hour - 1
        outbox.making.askAgain()
        assertTrue(outbox.tasks.value.none { it.isLate })
        now += 1
        outbox.making.askAgain()
        assertTrue(outbox.tasks.value.all { it.isLate && "Its time passed" in it.refused!! })
        for (one in listOf(alone, both)) outbox.making.yes(one.key)
        assertEquals(listOf(When(), When(When.WAIT, after = listOf("t1"), rule = "ended")), outbox.tasks.value.map { it.begins })
        // The key is the same: one that did arrive is never made again.
        assertEquals(listOf(alone.key, both.key), outbox.tasks.value.map { it.key })
    }

    @Test
    fun `the page is kept while it is written, and is empty once its task waits`() = runBlocking {
        val folder = temporary.newFolder()
        val outbox = opened(folder)
        outbox.keepForm { TaskForm("Compare", "three plans") }
        assertEquals("three plans", opened(folder).form?.text)
        outbox.addTask(task("Compare"))
        assertNull(opened(folder).form)
        assertNotNull(outbox.making.takeBack(outbox.tasks.value.single().key))
        assertTrue(opened(folder).tasks.value.isEmpty())
        // What an app without tasks has kept is read as before.
        val old = Kept.read("""{"v":1,"letters":[{"key":"k","chatId":"c","text":"hi","at":1}]}""".encodeToByteArray())
        assertEquals("hi", old.letters.single().text)
        assertTrue(old.tasks.isEmpty())
    }
}
