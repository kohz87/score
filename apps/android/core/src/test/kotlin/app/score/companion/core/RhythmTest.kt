package app.score.companion.core

import app.score.companion.core.screen.MOST_ZOOM
import app.score.companion.core.screen.Spot
import app.score.companion.core.screen.Rhythm
import app.score.companion.core.screen.Zoom
import app.score.companion.core.screen.gapOf
import kotlin.random.Random
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TestTimeSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When a screen is asked for again, and what of it is shown (decision 237). */
class RhythmTest {
    private data class Row(val spot: Spot, val free: Int, val metered: Int)
    /** Written down by hand, as in docs/ANDROID.md. */
    private val table = listOf(Row(Spot.PAGE, 1, 3), Row(Spot.LARGE, 1, 4), Row(Spot.CARD, 5, 15))

    @Test
    fun `the table`() {
        for ((spot, free, metered) in table) {
            assertEquals(free.seconds to metered.seconds, gapOf(spot, false, false) to gapOf(spot, true, false))
            assertEquals(maxOf(free, 3).seconds to maxOf(metered, 6).seconds, gapOf(spot, false, true) to gapOf(spot, true, true))
        }
    }

    private fun Random.time() = listOf(nextInt(50), nextInt(1_000), nextInt(20_000), nextInt(60_000)).random(this).milliseconds

    @Test
    fun `the one that waited longest is the most late, and one that nobody asked for yet goes before all`() {
        val time = TestTimeSource()
        val (first, second, third) = List(3) { Rhythm(time) }
        first.ask(Spot.CARD)
        time += 2.seconds
        second.ask(Spot.CARD)
        time += 9.seconds
        val order = listOf(first, second, third).sortedBy { it.due(Spot.CARD, false) }
        assertEquals(listOf(third, first, second), order)
        assertTrue(order.all { it.wait(Spot.CARD, false) == Duration.ZERO })
    }

    @Test
    fun `never faster than the table`() = forAll { random ->
        val time = TestTimeSource()
        val rhythm = Rhythm(time)
        val last = mutableMapOf<Boolean, Duration>()
        val began = time.markNow()
        repeat(60) {
            val (spot, isMetered) = random.one(Spot.entries) to random.nextBoolean()
            when (random.nextInt(6)) {
                0 -> rhythm.begin()
                1 -> rhythm.silent()
                2 -> rhythm.answered(random.nextBoolean())
                else -> if (rhythm.wait(spot, isMetered) == Duration.ZERO) {
                    val (now, least) = began.elapsedNow() to table.first { it.spot == spot }.run { if (isMetered) metered else free }.seconds
                    last[spot.isFull]?.let { assertTrue("${now - it} at $spot", now - it >= least) }
                    last[spot.isFull] = now
                    rhythm.ask(spot)
                }
            }
            time += random.time()
        }
        // And it always comes to an end.
        assertTrue(rhythm.wait(Spot.CARD, true) <= 15.seconds)
    }

    @Test
    fun `Live is only said while Score has answered within twice the rhythm plus 5 s`() = forAll { random ->
        val time = TestTimeSource()
        val rhythm = Rhythm(time)
        val began = time.markNow()
        var (answered, changed, looked) = Triple<Duration?, Duration, Duration>(null, Duration.ZERO, Duration.ZERO)
        repeat(60) {
            val now = began.elapsedNow()
            when (random.nextInt(5)) {
                0 -> { rhythm.begin(); looked = now; changed = now }
                1 -> rhythm.silent()
                2 -> random.nextBoolean().let { isNew -> rhythm.answered(isNew); answered = now; if (isNew) changed = now }
            }
            val (spot, isMetered) = random.one(Spot.entries) to random.nextBoolean()
            val row = table.first { it.spot == spot }
            val gap = (if (isMetered) row.metered else row.free).seconds.let { if (now - changed >= 30.seconds) maxOf(it, if (isMetered) 6.seconds else 3.seconds) else it }
            val limit = gap * 2 + 5.seconds
            assertEquals(answered?.let { now - it < limit } == true, rhythm.isLive(spot, isMetered))
            assertEquals(!rhythm.isLive(spot, isMetered) && now - looked >= limit, rhythm.isLate(spot, isMetered))
            assertTrue(rhythm.untilLate(spot, isMetered) > Duration.ZERO)
            time += random.time()
        }
    }

    @Test
    fun `the steps come with the first picture and with every third one`() {
        val rhythm = Rhythm(TestTimeSource())
        assertEquals(listOf(true, false, false, true, false, false, true), List(7) { rhythm.wantsSteps.also { rhythm.ask(Spot.PAGE) } })
    }

    /** What stands at a place of the window, as a place on the picture from 0 to 1. */
    private fun Zoom.under(atX: Float, atY: Float) = (x + atX) / scale to (y + atY) / scale

    @Test
    fun `zoom never shows a place outside the picture, and pressing twice brings it back`() = forAll(2_000) { random ->
        fun wild() = when (random.nextInt(8)) { 0 -> Float.NaN; 1 -> Float.POSITIVE_INFINITY; 2 -> -1e30f; else -> (random.nextFloat() - .5f) * listOf(.1f, 2f, 50f).random(random) }
        var zoom = Zoom.WHOLE
        repeat(20) {
            val (atX, atY) = random.nextFloat() to random.nextFloat()
            zoom = when (random.nextInt(4)) {
                0 -> zoom.pressed(atX, atY)
                1 -> {
                    val by = .5f + random.nextFloat() * 2
                    zoom.pinched(by, atX, atY)
                }
                2 -> zoom.pinched(wild(), wild(), wild())
                else -> zoom.dragged(wild(), wild())
            }
            assertTrue("$zoom", zoom.scale in 1f..MOST_ZOOM)
            for (corner in listOf(zoom.under(0f, 0f), zoom.under(1f, 1f))) assertTrue("$zoom shows $corner", corner.first in -1e-5f..1.00001f && corner.second in -1e-5f..1.00001f)
            assertEquals(Zoom.WHOLE, if (zoom.isOn) zoom.pressed(atX, atY) else zoom.pressed(atX, atY).pressed(1 - atX, atY))
        }
    }

    @Test
    fun `a press makes the place that was pressed large, and the picture follows the finger`() {
        val zoom = Zoom.WHOLE.pressed(.5f, .5f)
        assertEquals(2.1f, zoom.scale)
        val (x, y) = zoom.under(.5f, .5f)
        assertEquals(.5f, x, 1e-4f)
        assertEquals(.5f, y, 1e-4f)
        assertTrue(zoom.dragged(.2f, 0f).x < zoom.x)
        // At an edge there is nothing beyond it.
        assertEquals(0f, zoom.dragged(9f, 0f).x)
        assertFalse(Zoom.WHOLE.dragged(1f, 1f).isOn)
    }
}
