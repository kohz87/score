package app.score.companion

import android.graphics.Bitmap
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.screen.Spot
import app.score.companion.files.screenPicture
import app.score.companion.model.AppModel
import app.score.companion.model.Watched
import java.io.ByteArrayOutputStream
import kotlin.random.Random
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What is asked for the pictures of the agents' screens, and when nothing is (decision 237). In made-up time. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class WatchingTest : MadeUpLive() {
    private val png = ByteArrayOutputStream().also { Bitmap.createBitmap(8, 5, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    private val pictures = mutableListOf<Pair<Long, Ask>>()
    private val details = mutableListOf<Long>()
    private var open = 0
    private var most = 0
    private var state = "live"
    private var run: String? = "r"
    private var number = 1L
    private var stops = 0
    private var stopped: Attempt? = null
    /** How long Score takes for one answer. */
    private var takes = 0L
    /** When somebody last could see each of them, for the property. */
    private var mayAsk: (String) -> Boolean = { true }

    @Before
    fun screens() {
        says = { ask ->
            val path = ask.path.removePrefix("/app/v1/")
            if (!path.startsWith("screens/")) null else {
                val agentId = path.split("/")[1]
                if (ask.method == "GET") assertTrue("asked for $agentId while nobody looks", mayAsk(agentId))
                open += 1
                most = maxOf(most, open)
                try {
                    if (takes > 0) delay(takes)
                    when {
                        path.endsWith("/stop") -> { stops += 1; stopped ?: ok("""{"state":"stopped"}""").also { run = null; state = "off" } }
                        !path.endsWith("/picture") -> { details += clock.scheduler.currentTime; ok(detail(agentId)) }
                        else -> {
                            pictures += clock.scheduler.currentTime to ask
                            if (state != "live") Attempt.Answer(409, true, """{"error":{"code":"not_shown","message":"No."},"state":"$state"}""")
                            else if ("after=$number" in ask.query.orEmpty()) Attempt.Answer(204, false, "", tag = "\"$number\"")
                            else Attempt.Answer(200, false, "", png, "\"$number\"")
                        }
                    }
                } finally { open -= 1 }
            }
        }
    }
    private fun detail(agentId: String) =
        """{"agentId":"$agentId","state":"$state","what":null,"step":null,"lastUsed":null,"stopped":${run == null && state != "person"},"why":null,"run":${run?.let { "\"$it\"" }},"title":null,"seq":${if (state == "live") number else null},"width":8,"height":5,"steps":[],"chat":null,"taskId":null,"stop":${run?.let { """{"next":null}""" }}}"""

    private fun TestScope.after(ms: Long): Int { val from = pictures.size; advanceTimeBy(ms); runCurrent(); return pictures.size - from }
    private fun AppModel.look(who: Any, spot: Spot, isSeen: Boolean = true, agentId: String = "designer") = watching.watch(who, agentId, spot, isSeen)
    private val AppModel.now get() = watching.of("designer")

    @Test
    fun `one screen each second while it changes, slower when it stands still, and nothing once nobody looks`() = test {
        val model = start()
        assertEquals(0, after(60_000))
        model.look("page", Spot.PAGE)
        runCurrent()
        assertNotNull(model.now.picture)
        assertEquals(Watched.Mark.LIVE, model.now.mark)
        val changing = (1..20).sumOf { number += 1; after(1_000) }
        assertTrue("$changing", changing in 19..21)
        // The same one again isn't sent again.
        after(31_000)
        val still = after(30_000)
        assertTrue("$still", still in 9..11)
        assertTrue(pictures.last().second.query!!.endsWith("after=$number"))
        assertEquals(Watched.Mark.LIVE, model.now.mark)
        model.look("page", Spot.PAGE, isSeen = false)
        assertEquals(0, after(60_000))
        model.look("page", Spot.PAGE)
        assertTrue(after(5_000) > 0)
        model.leftScreen()
        assertNull(model.now.picture)
        assertEquals(0, after(60_000))
        model.cameToScreen()
        assertTrue(after(5_000) > 0)
    }

    @Test
    fun `a card is asked for every 5 seconds, and the large picture only while it is wanted`() = test {
        val model = start()
        model.look("card", Spot.CARD)
        runCurrent()
        assertTrue((1..6).sumOf { number += 1; after(5_000) } in 5..7)
        assertTrue(pictures.all { "size=small" in it.second.query!! })
        model.look("page", Spot.LARGE)
        runCurrent()
        // Another size is another picture, whatever its number.
        assertEquals("size=full", pictures.last().second.query)
        model.watching.unwatch("page")
        after(20_000)
        assertTrue("size=small" in pictures.last().second.query!!)
    }

    @Test
    fun `on a network that counts it is slower, and stops after 10 minutes without a touch`() = test {
        phone.isMetered = true
        val model = start()
        model.look("page", Spot.PAGE)
        runCurrent()
        assertTrue(model.now.isMetered)
        assertTrue((1..30).sumOf { number += 1; after(1_000) } in 9..11)
        after(600_000)
        assertTrue(model.now.isPaused)
        assertEquals(Watched.Mark.NONE, model.now.mark)
        assertNotNull(model.now.picture)
        assertEquals(0, after(600_000))
        model.watching.touched()
        assertTrue(after(5_000) > 0)
        assertFalse(model.now.isPaused)
        phone.isMetered = false
        after(1_200_000)
        assertFalse(model.now.isPaused)
    }

    @Test
    fun `without an answer the last picture stays, and is no longer called live`() = test {
        val model = start()
        model.look("page", Spot.PAGE)
        after(3_000)
        isThere = false
        after(4_000)
        assertEquals(Watched.Mark.LIVE, model.now.mark)
        after(10_000)
        assertEquals(Watched.Mark.LATE, model.now.mark)
        assertNotNull(model.now.picture)
        isThere = true
        after(5_000)
        assertEquals(Watched.Mark.LIVE, model.now.mark)
        // Nor while one question waits for its answer for long.
        takes = 60_000
        after(20_000)
        assertEquals(Watched.Mark.LATE, model.now.mark)
    }

    @Test
    fun `when somebody takes it over, the picture goes at once, and comes again after`() = test {
        val model = start()
        model.look("page", Spot.PAGE)
        after(2_000)
        state = "person"
        after(2_000)
        assertNull(model.now.picture)
        assertEquals("person", model.now.detail?.state)
        assertEquals(0, after(20_000))
        state = "live"
        after(4_000)
        assertNotNull(model.now.picture)
        // It went off: what stood there last stays.
        state = "off"
        after(4_000)
        assertNotNull(model.now.picture)
        assertEquals(Watched.Mark.NONE, model.now.mark)
    }

    @Test
    fun `what Score says while its page is being read is read after it`() = test {
        val model = start()
        model.look("page", Spot.PAGE)
        after(2_000)
        takes = 500
        model.watching.moved("designer")
        after(100)
        val before = details.size
        model.watching.moved("designer")
        after(1_100)
        assertTrue("${details.size - before}", details.size - before >= 2)
    }

    @Test
    fun `Stop is one press with one key, says how it went, and the page says that the person did it`() = test {
        val model = start()
        val keys = mutableListOf<String>()
        val before = says
        says = { if (it.path.endsWith("/stop")) keys += Regex("\"key\":\"([^\"]+)\"").find(it.json!!)!!.groupValues[1]; before(it) }
        model.look("page", Spot.PAGE)
        after(2_000)
        stopped = silence
        model.watching.stop("designer", "r")
        model.watching.stop("designer", "r")
        after(1_000)
        // Over a fresh connection once more, as everything that is sent.
        val first = stops
        assertTrue(first in 1..2)
        assertEquals("Score didn’t answer. Look here again; pressed once more it still counts once.", model.inside.value.notice)
        assertFalse(model.now.isStopping)
        stopped = Attempt.Answer(200, true, """{"state":"stopping"}""")
        repeat(3) { model.watching.stop("designer", "r") }
        after(1_000)
        assertEquals(first + 1, stops)
        assertTrue(model.now.isStopping)
        assertEquals(1, keys.toSet().size)
        run = null
        state = "off"
        after(10_000)
        assertFalse(model.now.isStopping)
        assertTrue(model.now.isStopped)
        assertNotNull(model.now.stoppedAt)
        assertNotNull(model.now.picture)
        // The next work isn't the one that was stopped.
        run = "r2"
        state = "live"
        after(20_000)
        assertFalse(model.now.isStopped)
        stopped = Attempt.Answer(409, true, """{"error":{"code":"over","message":"It had finished already."}}""")
        model.watching.stop("designer", "r2")
        after(1_000)
        assertEquals("It had finished already.", model.inside.value.notice)
        assertEquals(2, keys.toSet().size)
    }

    @Test
    fun `while the work goes on after a Stop it can be asked once more, with the same key, and only after a while`() = test {
        val model = start()
        val keys = mutableListOf<String>()
        val before = says
        says = { if (it.path.endsWith("/stop")) keys += Regex("\"key\":\"([^\"]+)\"").find(it.json!!)!!.groupValues[1]; before(it) }
        model.look("page", Spot.PAGE)
        after(2_000)
        stopped = Attempt.Answer(200, true, """{"state":"stopping"}""")
        for (times in 1..3) {
            model.watching.stop("designer", "r")
            after(8_000)
            model.watching.stop("designer", "r")
            assertFalse(model.now.isSlowToStop)
            after(4_000)
            assertTrue(model.now.isStopping && model.now.isSlowToStop)
            assertEquals(times, stops)
        }
        assertEquals(1, keys.toSet().size)
        // Somebody takes it over: Score says nothing of the work then, and that isn't its end.
        val work = run
        run = null
        state = "person"
        after(6_000)
        assertFalse(model.now.isStopped)
        run = work
        state = "live"
        after(6_000)
        assertTrue(model.now.isStopping)
        model.watching.stop("designer", "r")
        after(1_000)
        assertEquals(1, keys.toSet().size)
        run = null
        state = "off"
        after(6_000)
        assertFalse(model.now.isStopping || model.now.isSlowToStop)
        assertTrue(model.now.isStopped)
    }

    /** On a slow line each answer takes longer than the first card's turn: nobody may wait for ever, whoever stands first. */
    @Test
    fun `every screen that lies open has its turn, however slow the line is`() {
        for (slow in listOf(300L, 1_500L, 2_600L, 6_000L)) for (spot in listOf(Spot.CARD, Spot.PAGE)) test {
            pictures.clear()
            takes = slow
            val model = start()
            val all = listOf("designer", "builder", "lead", "reviewer")
            all.forEach { model.look(it, spot, agentId = it) }
            repeat(240) { number += 1; advanceTimeBy(1_000); runCurrent() }
            val each = all.map { id -> pictures.count { "/$id/" in it.second.path } }
            assertTrue("$slow $spot $each", each.min() > 0 && each.max() - each.min() <= 2)
            all.forEach { model.watching.unwatch(it) }
        }
    }

    /** Any order of showing, hiding, locking, going away, a changing network and slow answers, 150 times over. */
    @Test
    fun `never more than one question at a time, and none while nobody looks`() {
        for (seed in 1..150) test {
            val random = Random(seed)
            val looks = mutableMapOf<Int, Pair<String, Boolean>>()
            var isHere = true
            takes = 0
            isThere = true
            mayAsk = { id -> isHere && looks.values.any { it.first == id && it.second } }
            val model = start()
            repeat(40) {
                when (random.nextInt(8)) {
                    0, 1, 2 -> {
                        val (who, id) = random.nextInt(4) to listOf("designer", "builder", "lead").random(random)
                        val isSeen = random.nextInt(4) > 0
                        looks[who] = id to isSeen
                        model.look(who, Spot.entries.random(random), isSeen, id)
                    }
                    3 -> random.nextInt(4).let { looks -= it; model.watching.unwatch(it) }
                    4 -> { isHere = !isHere; if (isHere) model.cameToScreen() else model.leftScreen() }
                    5 -> phone.isMetered = random.nextBoolean()
                    6 -> { isThere = random.nextInt(3) > 0; takes = listOf(0L, 300L, 9_000L).random(random) }
                    else -> { number += 1; model.watching.touched() }
                }
                advanceTimeBy(random.nextLong(0, 8_000))
                runCurrent()
                assertTrue("seed $seed: $most at once", most <= 1)
                if (!isHere || looks.values.none { it.second }) assertEquals("seed $seed", 0, open)
            }
        }
        assertTrue(pictures.size > 1_000)
    }

    @Test
    fun `only a PNG of a size that a screen has is unpacked`() {
        assertNotNull(screenPicture(png))
        fun sized(wide: Int, high: Int) = png.copyOf().also { java.nio.ByteBuffer.wrap(it).putInt(16, wide).putInt(20, high) }
        for (bad in listOf(ByteArray(0), png.copyOf(20), sized(4_097, 5), sized(8, 4_097), sized(0, 5), sized(-1, 5), "GIF89a".toByteArray() + png)) assertNull(screenPicture(bad))
        val jpeg = ByteArrayOutputStream().also { Bitmap.createBitmap(8, 5, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
        assertNull(screenPicture(jpeg))
    }
}
