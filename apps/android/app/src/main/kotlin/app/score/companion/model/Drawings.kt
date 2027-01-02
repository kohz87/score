package app.score.companion.model

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import app.score.companion.core.drawn.Inks
import app.score.companion.core.drawn.Served
import app.score.companion.core.drawn.Turns
import app.score.companion.core.drawn.Walls
import app.score.companion.core.drawn.isDrawable
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.core.words.isTooMuch
import app.score.companion.core.words.needsFiles
import java.security.MessageDigest
import kotlin.coroutines.resume
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** What one place on the screen shows now. */
sealed interface Face {
    data object Waits : Face
    /** Its code stands there, and why. `isForGood`: another try would end the same way. */
    class Fails(val sentence: String, val isForGood: Boolean) : Face
    /** `n`: another number is another view. `isThere`: its first picture stands. */
    class Draws(val n: Int, val page: Served, val hasScripts: Boolean, val isMaker: Boolean, val ground: String, val isThere: Boolean) : Face
}

/** The view that draws, as far as the model knows it. */
interface Canvas {
    /** Says once that the page still answers. */
    fun ask(answered: () -> Unit)

    /** Ends the process that draws, for this page and all others. False: there is none to end. */
    fun kill(): Boolean

    /** Takes the page away at once, also when nothing is laid out any more. */
    fun end()
}

/**
 * The pages, drawings and diagrams on the screen: which of them are live (`Turns`), and what becomes of one that hangs or breaks. Its code stands in
 * its place then, and neither the chat nor the app ends with it. In memory only; all on the main thread but for `io`.
 */
class Drawings(private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val mermaid: () -> String) {
    private class Plan(val what: String, val page: Served, val hasScripts: Boolean, val isMaker: Boolean, val ground: String)
    private class Place(val drawn: Drawn, val inks: Inks) {
        /** The number of its words. To make it is to read all of them: first asked for in `io`. */
        val sum by lazy { MessageDigest.getInstance("SHA-256").digest(drawn.text.toByteArray()).joinToString("") { "%02x".format(it) } }
        var plan: Plan? = null
        var trouble: String? = null
        /** It would most likely be an empty box, and is drawn when the person says so. */
        var isHeld = false
        var work: Job? = null
        var watch: Job? = null
        /** 0: nothing of it is live. */
        var n = 0
        var canvas: Canvas? = null
    }

    private val turns = Turns()
    private val places = LinkedHashMap<Any, Place>()
    /** What Mermaid made. */
    private val made = LinkedHashMap<String, String>()
    /** What can't be drawn, and why; and the drawings that were counted and aren't too much. So nothing is counted again when it comes back to the screen. */
    private val wrong = HashMap<String, String>()
    private val light = HashSet<String>()
    private val wanted = HashSet<String>()
    private var count = 0
    private var moment by mutableIntStateOf(0)

    fun face(id: Any): Face {
        moment
        val one = places[id] ?: return Face.Waits
        one.trouble?.let { return Face.Fails(it, one.plan == null && !one.isHeld) }
        val plan = one.plan
        if (plan == null || one.n == 0) return Face.Waits
        return Face.Draws(one.n, plan.page, plan.hasScripts, plan.isMaker, plan.ground, !plan.isMaker && turns.stateOf(id) == Turns.State.DRAWN)
    }

    /** `id` stands on the screen now, and is to show this. */
    fun enter(id: Any, drawn: Drawn, inks: Inks) {
        leave(id)
        places[id] = Place(drawn, inks)
        prepare(id)
    }

    fun leave(id: Any) {
        val one = places.remove(id) ?: return
        one.work?.cancel()
        end(one)
        turns.leave(id)
        step()
    }

    /** The person wants it once more, after it failed. */
    fun again(id: Any) {
        val one = places[id] ?: return
        for (what in listOf(whatOf(one, false), whatOf(one, true))) {
            turns.again(what)
            wrong -= what
        }
        if (one.isHeld) wanted += whatOf(one, false)
        one.trouble = null
        one.plan = null
        prepare(id)
        moment++
    }

    private fun prepare(id: Any) {
        val one = places[id] ?: return
        one.work = scope.launch {
            val drawn = one.drawn
            withContext(io) { one.sum }
            val maker = whatOf(one, true)
            if (drawn.kind == DrawnKind.DRAWING && maker !in light && maker !in wrong) {
                if (withContext(io) { isTooMuch(drawn) }) wrong[maker] = "This drawing is too large to draw, so here is its code." else light += maker
            }
            val svg = made[maker]
            val mayDraw = drawn.kind != DrawnKind.PAGE || whatOf(one, false) in wanted
            one.isHeld = !mayDraw && withContext(io) { needsFiles(drawn.text) }
            val plan = if (maker in wrong || one.isHeld) null else withContext(io) {
                when {
                    drawn.kind == DrawnKind.PAGE -> Plan(whatOf(one, false), Walls.page(drawn.text), hasScripts = true, isMaker = false, WHITE)
                    drawn.kind == DrawnKind.DRAWING -> if (!isDrawable(drawn.text)) null
                        else Plan(whatOf(one, false), Walls.drawing(drawn.text, drawn.title), hasScripts = false, isMaker = false, WHITE)
                    svg != null -> Plan(whatOf(one, false), Walls.drawing(svg, drawn.title, one.inks.ground), hasScripts = false, isMaker = false, one.inks.ground)
                    else -> Plan(maker, Walls.maker(mermaid(), drawn.text, one.inks), hasScripts = true, isMaker = true, one.inks.ground)
                }
            }
            end(one)
            one.plan = plan
            if (one.isHeld) one.trouble = "This page needs files from outside, so here is its code."
            else if (plan == null) one.trouble = wrong[maker] ?: "This ${nameOf(drawn)} has a mistake, so here is its code."
            else turns.enter(id, plan.what, plan.hasScripts)
            step()
        }
    }

    private fun nameOf(drawn: Drawn) = drawn.kind.title.lowercase()

    /** The same words are the same thing wherever they stand. A diagram is another one with other colours. */
    private fun whatOf(one: Place, isMaker: Boolean): String =
        one.drawn.kind.let { "$it ${it == DrawnKind.DIAGRAM && one.inks.isDark} ${isMaker && it == DrawnKind.DIAGRAM} ${one.sum}" }

    private fun end(one: Place) {
        one.watch?.cancel()
        one.canvas?.end()
        one.canvas = null
        one.n = 0
    }

    /** Brings each place to where its turn is. */
    private fun step() {
        for ((id, one) in places) {
            val state = turns.stateOf(id)
            val plan = one.plan ?: continue
            if (state == null && one.trouble == null) one.trouble = "This ${nameOf(one.drawn)} was stopped, so here is its code."
            if (state == null || state == Turns.State.WAITS) end(one)
            else if (one.n == 0) {
                one.n = ++count
                one.watch = scope.launch { delay((if (plan.isMaker) MAKE_MS else BEGIN_MS).milliseconds); stuck(one) }
            }
        }
        moment++
    }

    private fun at(id: Any, n: Int): Place? = places[id]?.takeIf { it.n == n && n != 0 }

    // What the views say. `n` is that of their face: one that was taken away has nothing to say any more.

    fun begins(id: Any, n: Int, canvas: Canvas) = at(id, n)?.let { it.canvas = canvas } ?: canvas.end()

    fun drew(id: Any, n: Int) {
        val one = at(id, n)?.takeIf { it.plan?.isMaker == false && turns.stateOf(id) == Turns.State.BEGINS } ?: return
        one.watch?.cancel()
        one.watch = if (one.plan?.hasScripts == true) scope.launch { listen(one) } else null
        turns.drew(id)
        step()
    }

    /** A page that hangs later holds up every other one. */
    private suspend fun listen(one: Place) {
        while (true) {
            delay(BEAT_MS.milliseconds)
            val canvas = one.canvas ?: return
            withTimeoutOrNull(BEGIN_MS.milliseconds) { suspendCancellableCoroutine<Unit> { waiting -> canvas.ask { if (waiting.isActive) waiting.resume(Unit) } } } ?: break
        }
        stuck(one)
    }

    /** What Mermaid made of a diagram; null: it has a mistake, or is too large. */
    fun made(id: Any, n: Int, svg: String?, isLarge: Boolean = false) {
        val one = at(id, n)?.takeIf { it.plan?.isMaker == true } ?: return
        val what = whatOf(one, true)
        if (svg == null) wrong[what] = if (isLarge) "This diagram is too large to draw, so here is its code." else "This diagram has a mistake, so here is its code."
        else {
            made[what] = svg
            while (made.size > 1 && made.values.sumOf { it.length } > MOST_MADE) made.remove(made.keys.first())
        }
        end(one)
        one.plan = null
        turns.drew(id)
        turns.leave(id)
        step()
        prepare(id)
    }

    fun unresponsive(id: Any, n: Int) { at(id, n)?.let { one -> scope.launch { stuck(one) } } }

    private suspend fun stuck(one: Place) {
        val n = one.n
        // Android says itself when it is gone; if it doesn't, it is gone all the same.
        if (one.canvas?.kill() == true) delay(GONE_MS.milliseconds)
        if (one.n == n) gone()
    }

    /** The process that draws has ended, whoever ended it. Each view says so, and the first one counts. */
    fun gone(id: Any, n: Int) { if (at(id, n) != null) gone() }

    private fun gone() {
        // A view whose process is gone is of no use any more.
        places.values.forEach(::end)
        turns.ended()
        step()
    }

    /** This phone has no part that draws, or is just getting a new one. */
    fun cannot(id: Any, n: Int) {
        val one = at(id, n) ?: return
        end(one)
        one.trouble = CANNOT
        turns.leave(id)
        step()
    }

    /** Off the screen: nothing is drawn behind a lock, or while nobody looks. */
    fun rest() {
        places.values.forEach(::end)
        turns.rest()
        step()
    }

    fun goOn() {
        turns.goOn()
        step()
    }

    fun forget() {
        for (one in places.values) one.work?.cancel().also { end(one) }
        places.clear()
        made.clear()
        wrong.clear()
        light.clear()
        wanted.clear()
        turns.forget()
        moment++
    }

    private companion object {
        const val WHITE = "#ffffff"
        const val CANNOT = "This phone can’t draw it, so here is its code."
        const val BEGIN_MS = 10_000
        const val MAKE_MS = 10_000
        const val BEAT_MS = 5_000
        const val GONE_MS = 3_000
        /** In signs. */
        const val MOST_MADE = 4_000_000
    }
}
