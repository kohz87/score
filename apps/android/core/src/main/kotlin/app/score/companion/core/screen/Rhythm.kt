package app.score.companion.core.screen

import kotlin.time.ComparableTimeMark
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/** Where a picture of a screen stands, and how long lies between two questions for it: on a free network, and on one that counts. */
enum class Spot(val free: Duration, val metered: Duration, val isFull: Boolean) {
    /** On Home and in the list. */
    CARD(5.seconds, 15.seconds, false),
    /** On its own page. */
    PAGE(1.seconds, 3.seconds, false),
    /** Zoomed, or over the whole phone. */
    LARGE(1.seconds, 4.seconds, true),
}

private val STILL_AFTER = 30.seconds
private val STILL_FREE = 3.seconds
private val STILL_METERED = 6.seconds
/** What an answer may take besides two rounds. */
private val GRACE = 5.seconds
/** On a network that counts nobody watches for longer without a touch. */
val WATCHED_FOR = 10.minutes

/** The table of docs/ANDROID.md, "Screens". `isStill`: nothing has changed for a while, or nothing was answered. */
fun gapOf(spot: Spot, isMetered: Boolean, isStill: Boolean): Duration =
    if (isMetered) maxOf(spot.metered, if (isStill) STILL_METERED else Duration.ZERO) else maxOf(spot.free, if (isStill) STILL_FREE else Duration.ZERO)

/** When one screen is asked for again, and how long what stands there may be called live. It asks nothing itself. */
class Rhythm(private val time: TimeSource.WithComparableMarks) {
    private val asked = mutableMapOf<Boolean, ComparableTimeMark>()
    private var from = time.markNow()
    private var changed = time.markNow()
    private var answered: ComparableTimeMark? = null
    private var isSilent = false
    private var pictures = 0

    /** Somebody looks who didn't before. */
    fun begin() {
        from = time.markNow()
        changed = time.markNow()
        pictures = 0
    }

    /** With each third picture its steps are read too, and with the first. */
    val wantsSteps: Boolean get() = pictures % 3 == 0

    fun gap(spot: Spot, isMetered: Boolean) = gapOf(spot, isMetered, isSilent || changed.elapsedNow() >= STILL_AFTER)

    /** Until the next question of this size may go. Below zero it is late by so much: of several that are, the one that has waited longest goes first. */
    fun due(spot: Spot, isMetered: Boolean): Duration = asked[spot.isFull]?.let { gap(spot, isMetered) - it.elapsedNow() } ?: (-from.elapsedNow() - gap(spot, isMetered))

    fun wait(spot: Spot, isMetered: Boolean): Duration = due(spot, isMetered).coerceAtLeast(Duration.ZERO)

    fun ask(spot: Spot) {
        asked[spot.isFull] = time.markNow()
        pictures += 1
    }

    /** `isNew`: another picture than before. That it is still the same is an answer too. */
    fun answered(isNew: Boolean) {
        answered = time.markNow()
        isSilent = false
        if (isNew) changed = time.markNow()
    }

    fun silent() { isSilent = true }

    private fun limit(spot: Spot, isMetered: Boolean) = gapOf(spot, isMetered, changed.elapsedNow() >= STILL_AFTER) * 2 + GRACE

    /** Score has answered within twice the time of the table and 5 seconds. */
    fun isLive(spot: Spot, isMetered: Boolean): Boolean = answered?.let { it.elapsedNow() < limit(spot, isMetered) } == true

    /** It hasn't, although somebody has looked for so long. */
    fun isLate(spot: Spot, isMetered: Boolean): Boolean = !isLive(spot, isMetered) && from.elapsedNow() >= limit(spot, isMetered)

    /** Until `isLive` or `isLate` may say something else. */
    fun untilLate(spot: Spot, isMetered: Boolean): Duration =
        listOfNotNull(answered, from).map { limit(spot, isMetered) - it.elapsedNow() }.filter { it > Duration.ZERO }.minOrNull() ?: 1.seconds
}
