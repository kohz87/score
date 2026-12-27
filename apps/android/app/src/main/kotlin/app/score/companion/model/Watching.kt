package app.score.companion.model

import android.graphics.Bitmap
import androidx.compose.runtime.mutableStateMapOf
import app.score.companion.core.api.ScreenDetail
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.screen.Rhythm
import app.score.companion.core.screen.Spot
import app.score.companion.core.screen.WATCHED_FOR
import app.score.companion.core.talk.PASSING
import app.score.companion.core.task.Press
import app.score.companion.core.task.PressKeys
import app.score.companion.files.screenPicture
import java.time.Instant
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** What of one screen stands on the phone, in memory only. */
data class Watched(
    val detail: ScreenDetail? = null,
    /** Why its page can't be read. */
    val trouble: String? = null,
    val picture: Bitmap? = null,
    /** Of Score's last answer about the picture. */
    val at: Instant? = null,
    val mark: Mark = Mark.NONE,
    val isMetered: Boolean = false,
    /** Nobody has touched the phone for long, and the network counts. */
    val isPaused: Boolean = false,
    /** The work that was pressed to stop and goes on yet. */
    val stopping: String? = null,
    /** It goes on for long after that, so it can be asked for once more. */
    val isSlowToStop: Boolean = false,
    /** The person stopped the last work here, on this phone. */
    val stoppedAt: Instant? = null,
) {
    /** `NONE`: nothing can be said, or nothing is there to look at. */
    enum class Mark { NONE, LIVE, LATE }

    val isStopping: Boolean get() = stopping != null && detail?.run == stopping
    val isStopped: Boolean get() = detail?.run == null && (stoppedAt != null || detail?.stopped == true)
}

/**
 * The pictures of the agents' screens (decision 237). One question at a time over a connection of their own, by the clock of `Rhythm`, and only
 * for what somebody looks at. A picture is in memory only, and gone when the app isn't on the screen. Nobody can type into a screen from here.
 */
class Watching(
    private val phone: Phone, private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val say: (String) -> Unit, private val ended: () -> Unit,
) {
    var reading: Reading? = null
    private val shown = mutableStateMapOf<String, Watched>()

    private class Watcher(val agentId: String, val spot: Spot, val isSeen: Boolean)
    private class Held(val seq: Long, val isFull: Boolean)
    private val watchers = LinkedHashMap<Any, Watcher>()
    private val held = HashMap<String, Held>()
    private val rhythms = HashMap<String, Rhythm>()
    /** What Score says of these is read before anything else. */
    private val stale = LinkedHashSet<String>()
    private val keys = PressKeys()

    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val marks = Channel<Unit>(Channel.CONFLATED)
    private var touchedAt = phone.time.markNow()
    private var isPaused = false
    private var loop: Job? = null
    private var question: Pair<Pair<String, Spot>, Job>? = null
    private var ending: Job? = null

    private val _isShowing = MutableStateFlow(false)
    /** A screen may stand on the phone now, so the phone's list of recent apps gets no picture of it. */
    val isShowing: StateFlow<Boolean> = _isShowing.asStateFlow()

    fun of(agentId: String): Watched = shown[agentId] ?: Watched()

    // Who looks

    /** `who` has a place for this screen. `isSeen`: it lies open before the person; else nothing is asked for it. */
    fun watch(who: Any, agentId: String, spot: Spot, isSeen: Boolean) {
        val wasSeen = seen().containsKey(agentId)
        watchers[who] = Watcher(agentId, spot, isSeen)
        if (isSeen && !wasSeen) {
            rhythmOf(agentId).begin()
            touchedAt = phone.time.markNow()
        }
        changed()
    }

    fun unwatch(who: Any) {
        watchers.remove(who)
        changed()
    }

    /** The person is there. */
    fun touched() {
        touchedAt = phone.time.markNow()
        if (isPaused) changed()
    }

    /** Score says that a screen went on or off. */
    fun moved(agentId: String?) {
        stale += if (agentId == null) seen().keys else setOf(agentId)
        wake.trySend(Unit)
    }

    /** Each screen that lies open, where it is largest. */
    private fun seen(): Map<String, Spot> = watchers.values.filter { it.isSeen }.groupBy { it.agentId }.mapValues { (_, all) -> all.maxOf { it.spot } }

    private fun rhythmOf(agentId: String) = rhythms.getOrPut(agentId) { Rhythm(phone.time) }

    private fun changed() {
        _isShowing.value = watchers.isNotEmpty()
        val seen = seen()
        question?.let { (what, job) -> if (seen[what.first] != what.second) job.cancel() }
        ending?.cancel()
        // Whoever goes from the list to one of them and back finds them again.
        ending = scope.launch {
            delay(KEPT)
            val left = watchers.values.mapTo(HashSet()) { it.agentId }
            for (id in shown.keys.toList()) if (id !in left) drop(id)
            if (seen().isEmpty()) reading?.closeScreens()
        }
        wake.trySend(Unit)
        marks.trySend(Unit)
    }

    private fun drop(agentId: String) {
        shown.remove(agentId)
        held.remove(agentId)
        rhythms.remove(agentId)
        stale -= agentId
    }

    // When

    /** The app is on the screen, and open. */
    fun begin() {
        loop?.cancel()
        touchedAt = phone.time.markNow()
        for (id in seen().keys) rhythmOf(id).begin()
        loop = scope.launch {
            launch { marking() }
            asking()
        }
        changed()
    }

    /** Nobody looks at the app any more. */
    fun leave() {
        loop?.cancel()
        question = null
        for (id in shown.keys.toList()) drop(id)
        ending?.cancel()
        ending = scope.launch { delay(KEPT); reading?.closeScreens() }
    }

    fun forget() {
        leave()
        ending?.cancel()
        reading = null
    }

    private suspend fun asking() = coroutineScope {
        while (true) {
            val seen = seen()
            val isMetered = phone.isMetered
            isPaused = isMetered && touchedAt.elapsedNow() >= WATCHED_FOR
            if (seen.isEmpty() || isPaused) {
                marks.trySend(Unit)
                wake.receive()
                continue
            }
            // Not the first one that is due: on a slow line the first is due again when its answer comes, and the others would never be asked for.
            val agentId = seen.keys.find { it in stale } ?: seen.minBy { (id, spot) -> rhythmOf(id).due(spot, isMetered) }.key
            val spot = seen.getValue(agentId)
            val wait = if (agentId in stale) Duration.ZERO else rhythmOf(agentId).wait(spot, isMetered)
            if (wait > Duration.ZERO) {
                // Now and then a look at the network, too: it may have begun to count.
                withTimeoutOrNull(wait) { wake.receive() }
                continue
            }
            val job = launch { if (agentId in stale) steps(agentId) else round(agentId, spot) }
            question = (agentId to spot) to job
            job.join()
            question = null
            marks.trySend(Unit)
        }
    }

    /** `Live` goes by itself when Score says nothing, whatever a question waits for. */
    private suspend fun marking() {
        while (true) {
            val (seen, isMetered) = seen() to phone.isMetered
            for ((id, spot) in seen) change(id) {
                val rhythm = rhythmOf(id)
                val mark = when {
                    detail?.isLive != true || isPaused || isStopped -> Watched.Mark.NONE
                    rhythm.isLive(spot, isMetered) -> Watched.Mark.LIVE
                    rhythm.isLate(spot, isMetered) -> Watched.Mark.LATE
                    else -> Watched.Mark.NONE
                }
                copy(mark = mark, isMetered = isMetered, isPaused = this@Watching.isPaused)
            }
            val next = seen.map { (id, spot) -> rhythmOf(id).untilLate(spot, isMetered) }.minOrNull()
            if (next == null) marks.receive() else withTimeoutOrNull(next) { marks.receive() }
        }
    }

    private fun change(agentId: String, how: Watched.() -> Watched) {
        val (before, now) = of(agentId).let { it to it.how() }
        if (now != before) shown[agentId] = now
    }

    // What

    private suspend fun round(agentId: String, spot: Spot) {
        val rhythm = rhythmOf(agentId)
        if (rhythm.wantsSteps || of(agentId).detail == null) stale += agentId
        rhythm.ask(spot)
        if (agentId in stale) steps(agentId)
        val seq = of(agentId).detail?.takeIf { it.isLive }?.seq
        if (seq != null) picture(agentId, spot, rhythm)
    }

    private suspend fun steps(agentId: String) {
        // What Score says while this is on its way is read after it.
        stale -= agentId
        val api = reading?.api ?: return
        val told = try {
            api.screen(agentId)
        } catch (e: CancellationException) {
            stale += agentId
            throw e
        }
        when (told) {
            is Told.Good -> {
                val now = told.value
                // Somebody has control, or it went elsewhere: what stands there isn't shown any longer.
                val isGone = !now.isLive && now.state != "off"
                if (isGone) held.remove(agentId)
                change(agentId) {
                    // While somebody has control Score says nothing of the work, so not that it is over either.
                    val hasEnded = stopping != null && now.state != "person" && now.run != stopping
                    if (hasEnded) keys.answered(pressOf(stopping))
                    copy(
                        detail = now, trouble = null, picture = if (isGone) null else picture, stopping = if (hasEnded) null else stopping, isSlowToStop = isSlowToStop && !hasEnded,
                        stoppedAt = when { now.run != null && now.run != stopping -> null; hasEnded -> phone.now().takeIf { now.stopped }; else -> stoppedAt },
                    )
                }
            }
            is Told.Refused, Told.NotUnderstood -> {
                // Its picture doesn't stay either: who can't read the page isn't shown what stands there.
                rhythmOf(agentId).silent()
                held.remove(agentId)
                change(agentId) { copy(detail = null, picture = null, trouble = wordsOf(told as Told.Trouble)) }
            }
            is Told.Trouble -> rhythmOf(agentId).silent()
        }
    }

    private suspend fun picture(agentId: String, spot: Spot, rhythm: Rhythm) {
        val before = held[agentId]?.takeIf { it.isFull == spot.isFull }
        when (val told = reading?.api?.screenPicture(agentId, spot.isFull, before?.seq)) {
            is Told.Good -> {
                val new = told.value
                val picture = new?.let { withContext(io) { screenPicture(it.png) } ?: return rhythm.silent() }
                if (new != null) held[agentId] = Held(new.seq, spot.isFull)
                rhythm.answered(isNew = new != null)
                change(agentId) { copy(picture = picture ?: this.picture, at = phone.now()) }
            }
            // It went off meanwhile, or somebody took it over: its page says which.
            is Told.Refused -> if (told.code == "not_shown") stale += agentId else rhythm.silent()
            is Told.Trouble, null -> rhythm.silent()
        }
    }

    // Stop

    /** Ends the one work that stood on the screen. Pressed twice, or again after a lost answer or while the work goes on, it is one press. */
    fun stop(agentId: String, run: String) {
        val reading = reading ?: return
        if (of(agentId).run { stopping == run && !isSlowToStop }) return
        change(agentId) { copy(stopping = run, isSlowToStop = false) }
        scope.launch {
            val going = keys.of(pressOf(run))
            val told = reading.api.stopScreen(agentId, going.key, run)
            // Its key stays while the work goes on: with it Score asks the engine once more, and with another one it would be another Stop.
            if (told is Told.Good && told.value.isOver || told is Told.Refused && told.code !in PASSING) keys.answered(going.press)
            // Else it stands there as stopping, until Score says that it has ended.
            if (told !is Told.Good) change(agentId) { if (stopping == run) copy(stopping = null) else this }
            when (told) {
                is Told.Good -> if (!told.value.isOver) launch {
                    delay(AGAIN_AFTER)
                    change(agentId) { if (stopping == run) copy(isSlowToStop = true) else this }
                }
                is Told.NotReached -> say(unsure(told.failure))
                is Told.Trouble -> say(wordsOf(told))
            }
            if (watchers.values.any { it.agentId == agentId }) moved(agentId)
            ended()
        }
    }

    private fun unsure(failure: Failure) =
        if (failure.why == Why.NO_NETWORK) "This phone has no network. Nothing was stopped." else "Score didn’t answer. Look here again; pressed once more it still counts once."

    private fun pressOf(run: String) = Press(run, "stop", "")

    private companion object {
        val KEPT = 15.seconds
        val AGAIN_AFTER = 10.seconds
    }
}
