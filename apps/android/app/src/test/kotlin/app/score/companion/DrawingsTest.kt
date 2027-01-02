package app.score.companion

import app.score.companion.core.drawn.Inks
import app.score.companion.core.drawn.Turns
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.model.Canvas
import app.score.companion.model.Drawings
import app.score.companion.model.Face
import kotlin.coroutines.CoroutineContext
import kotlin.random.Random
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What becomes of pages that draw, hang, break and go, in made-up time and without one of Android's views. */
@OptIn(ExperimentalCoroutinesApi::class)
class DrawingsTest {
    private val dark = Inks(true, "#1c2027")
    private val light = Inks(false, "#ffffff")
    private fun page(words: String) = Drawn(DrawnKind.PAGE, "Page", "<html>$words")
    private fun svg(words: String) = Drawn(DrawnKind.DRAWING, "Drawing", "<svg>$words</svg>")
    private fun diagram(words: String) = Drawn(DrawnKind.DIAGRAM, "Diagram", words)

    private class View(val answers: Boolean = true) : Canvas {
        var killed = 0
        var ends = 0
        override fun ask(answered: () -> Unit) { if (answers) answered() }
        override fun kill(): Boolean { killed += 1; return true }
        override fun end() { ends += 1 }
    }

    private var mermaids = 0
    private lateinit var drawings: Drawings
    private val views = mutableMapOf<Int, View>()
    private fun test(block: suspend TestScope.() -> Unit) = runTest(StandardTestDispatcher()) {
        drawings = Drawings(backgroundScope, StandardTestDispatcher(testScheduler)) { mermaids += 1; "void 0" }
        block()
    }
    private fun TestScope.wait(ms: Long = 0) { advanceTimeBy(ms); runCurrent() }
    private fun draws(id: Any) = drawings.face(id) as? Face.Draws
    private fun begins(id: Any) = draws(id)?.isThere == false
    private fun fails(id: Any) = (drawings.face(id) as? Face.Fails)?.sentence

    /** As the screen does it: each face that draws gets its view. */
    private fun look(id: Any, answers: Boolean = true): View? = draws(id)?.let { face -> views.getOrPut(face.n) { View(answers).also { drawings.begins(id, face.n, it) } } }
    private fun drew(id: Any) { look(id); drawings.drew(id, draws(id)!!.n) }

    @Test
    fun `a page that never ends gives its place to its code after ten seconds, and the next one draws`() = test {
        drawings.enter("one", svg("<path/>"), dark)
        wait()
        drew("one")
        drawings.enter("hangs", page("hangs"), dark)
        wait()
        val view = look("hangs")!!
        wait(9_999)
        assertEquals(0, view.killed)
        wait(1)
        assertEquals(1, view.killed)
        // Android says so for each view, and the first one counts.
        val (a, b) = draws("hangs")!!.n to draws("one")!!.n
        drawings.gone("one", b)
        drawings.gone("hangs", a)
        wait(5_000)
        assertEquals("This page was stopped, so here is its code.", fails("hangs"))
        assertEquals(1, view.ends)
        assertTrue(draws("one")!!.n > b)
        drew("one")
        assertTrue(draws("one")!!.isThere)
    }

    @Test
    fun `when Android doesn't say that it is gone, it is gone all the same`() = test {
        drawings.enter(1, page("bad"), dark)
        wait()
        look(1)
        wait(13_001)
        assertTrue(fails(1)!!.startsWith("This page was stopped"))
        assertFalse((drawings.face(1) as Face.Fails).isForGood)
    }

    @Test
    fun `a page that hangs later has one try more, and then its code stands there until the person presses`() = test {
        drawings.enter(1, page("later"), dark)
        drawings.enter(2, svg("<path/>"), dark)
        wait()
        repeat(2) { round ->
            repeat(2) { for (id in 1..2) if (begins(id)) { look(id, answers = false); drew(id); wait() } }
            assertTrue("$round", draws(1)!!.isThere && draws(2)!!.isThere)
            wait(18_001)
        }
        assertTrue(fails(1) != null)
        if (begins(2)) drew(2)
        assertTrue(draws(2)!!.isThere)
        drawings.again(1)
        wait()
        assertEquals(null, fails(1))
        assertTrue(draws(1) != null)
    }

    /** The next one is already beginning when the page is heard to be silent: its ten seconds are over first. */
    @Test
    fun `a page that hangs just after its first picture is stopped, and the good ones beside it are drawn`() = test {
        val good = listOf("a", "b", "c", "d")
        for (id in good) drawings.enter(id, svg("<path id='$id'/>"), dark)
        drawings.enter("maker", diagram("pie"), dark)
        drawings.enter("hangs", page("hangs"), dark)
        wait()
        val all = good + "maker" + "hangs"
        repeat(60) {
            val isHeldUp = draws("hangs")?.isThere == true
            for (id in all) if (begins(id)) {
                look(id, answers = id != "hangs")
                if (isHeldUp) continue
                val face = draws(id)!!
                if (face.isMaker) drawings.made(id, face.n, "<svg xmlns='http://www.w3.org/2000/svg'/>") else drew(id)
                break
            }
            wait(1_000)
            assertEquals(emptyList<Any>(), (all - "hangs").filter { fails(it) != null })
        }
        assertEquals("This page was stopped, so here is its code.", fails("hangs"))
        assertTrue((all - "hangs").all { draws(it)?.isThere == true })
    }

    @Test
    fun `a page that needs files from outside stands as code until the person wants it drawn`() = test {
        val page = page("<script src=https://cdn.example/a.js></script>")
        drawings.enter(1, page, dark)
        wait(60_000)
        assertEquals("This page needs files from outside, so here is its code.", fails(1))
        assertFalse((drawings.face(1) as Face.Fails).isForGood)
        drawings.again(1)
        wait()
        drew(1)
        assertTrue(draws(1)!!.isThere)
        // Also elsewhere, such as where it fills the screen, until Unlink.
        drawings.enter(2, page, dark)
        wait()
        assertTrue(begins(2))
        drawings.forget()
        drawings.enter(3, page, dark)
        wait()
        assertTrue(fails(3) != null)
    }

    /** The count takes its time, and the chat doesn't wait for it: the place is there at once, and the answer is kept for as long as the phone is linked. */
    @Test
    fun `a drawing is counted beside the chat and only once, and one that is too much stands as code`() = runTest(StandardTestDispatcher()) {
        val later = ArrayDeque<Runnable>()
        val beside = object : CoroutineDispatcher() { override fun dispatch(context: CoroutineContext, block: Runnable) { later += block } }
        drawings = Drawings(backgroundScope, beside) { "" }
        val bomb = svg("<g id='a'>${"<path/>".repeat(1_000)}</g>${"<use href='#a'/>".repeat(300)}")
        drawings.enter(1, bomb, dark)
        drawings.enter(2, svg("<path/>"), dark)
        wait(60_000)
        // Nothing of it ran on the main thread.
        assertEquals(listOf(Face.Waits, Face.Waits), listOf(drawings.face(1), drawings.face(2)))
        fun bothGoOn(steps: Int) = repeat(steps) { List(later.size) { later.removeFirst() }.forEach(Runnable::run); runCurrent() }
        bothGoOn(1)
        assertEquals(listOf(Face.Waits, Face.Waits), listOf(drawings.face(1), drawings.face(2)))
        bothGoOn(5)
        assertEquals("This drawing is too large to draw, so here is its code.", fails(1))
        assertTrue((drawings.face(1) as Face.Fails).isForGood)
        assertTrue(begins(2))
        // Back on the screen: its words' number is enough.
        drawings.enter(3, bomb.copy(text = String(bomb.text.toCharArray())), dark)
        runCurrent()
        bothGoOn(1)
        assertEquals("This drawing is too large to draw, so here is its code.", fails(3))
    }

    /** The phone's memory: each live page costs some. */
    @Test
    fun `of many on one screen the eight that came last are live, and another begins when one of them goes`() = test {
        for (id in 1..20) drawings.enter(id, svg("$id"), dark)
        wait()
        repeat(20) { for (id in 1..20) if (begins(id)) { drew(id); wait() } }
        assertEquals((13..20).toList(), (1..20).filter { draws(it) != null })
        drawings.leave(15)
        wait()
        assertEquals((12..20).toList() - 15, (1..20).filter { draws(it) != null })
    }

    @Test
    fun `one that answers is left alone`() = test {
        drawings.enter(1, page("good"), dark)
        wait()
        val view = look(1)!!
        drew(1)
        wait(600_000)
        assertEquals(0, view.killed + view.ends)
        assertTrue(draws(1)!!.isThere)
    }

    @Test
    fun `a diagram is made once for each look, and what came of it is a drawing without scripts`() = test {
        drawings.enter(1, diagram("pie"), dark)
        wait()
        val maker = draws(1)!!
        look(1)
        assertTrue(maker.isMaker && maker.hasScripts && !maker.isThere)
        // Only its maker says what it made.
        drawings.drew(1, maker.n)
        assertFalse(draws(1)!!.isThere)
        drawings.made(1, maker.n, "<svg xmlns='http://www.w3.org/2000/svg'/>")
        wait()
        val still = draws(1)!!
        assertTrue(!still.isMaker && !still.hasScripts && still.ground == dark.ground && still.n != maker.n)
        drew(1)
        drawings.leave(1)
        drawings.enter(2, diagram("pie"), dark)
        wait()
        assertFalse(draws(2)!!.isMaker)
        assertEquals(1, mermaids)
        drawings.enter(2, diagram("pie"), light)
        wait()
        assertTrue(draws(2)!!.isMaker)
    }

    @Test
    fun `a mistake is said in one sentence, and isn't tried again by scrolling`() = test {
        drawings.enter(1, diagram("pie ["), dark)
        wait()
        drawings.made(1, draws(1)!!.n, null)
        wait()
        assertEquals("This diagram has a mistake, so here is its code.", fails(1))
        assertTrue((drawings.face(1) as Face.Fails).isForGood)
        drawings.leave(1)
        drawings.enter(1, diagram("pie ["), dark)
        wait()
        assertEquals("This diagram has a mistake, so here is its code.", fails(1))
        assertEquals(1, mermaids)
        drawings.enter(5, diagram("huge"), dark)
        wait()
        drawings.made(5, draws(5)!!.n, null, isLarge = true)
        wait()
        assertEquals("This diagram is too large to draw, so here is its code.", fails(5))
        drawings.leave(5)
        drawings.enter(2, svg("<g>"), dark)
        wait()
        assertEquals("This drawing has a mistake, so here is its code.", fails(2))
        drawings.enter(3, diagram("slow"), dark)
        wait()
        look(3)
        wait(13_001)
        assertEquals("This diagram was stopped, so here is its code.", fails(3))
        drawings.enter(4, page("x"), dark)
        wait()
        drawings.cannot(4, draws(4)!!.n)
        assertEquals("This phone can’t draw it, so here is its code.", fails(4))
    }

    @Test
    fun `off the screen every view ends at once, and nothing is left after Unlink`() = test {
        for (id in 1..3) { drawings.enter(id, page("$id"), dark); wait(); drew(id) }
        val before = (1..3).map { look(it)!! }
        drawings.rest()
        assertTrue(before.all { it.ends == 1 } && (1..3).all { drawings.face(it) == Face.Waits })
        drawings.enter(4, page("4"), dark)
        wait(60_000)
        assertEquals(Face.Waits, drawings.face(4))
        drawings.goOn()
        repeat(4) { (1..4).firstOrNull(::begins)?.let(::drew); wait() }
        assertTrue((1..4).all { draws(it)?.isThere == true })
        val after = (1..4).map { look(it)!! }
        drawings.forget()
        assertTrue(after.all { it.ends == 1 } && (1..4).all { drawings.face(it) == Face.Waits })
        wait(60_000)
        assertTrue(after.all { it.killed == 0 })
    }

    @Test
    fun `whatever is scrolled, every view that began ends, few are live, and one that was taken away has nothing to say`() = test {
        val random = Random(7)
        val there = mutableSetOf<Int>()
        repeat(1_500) {
            val id = random.nextInt(14)
            when (random.nextInt(9)) {
                0, 1, 2 -> { drawings.enter(id, if (id % 2 == 0) page("$id") else svg("<path id='$id'/>"), dark); there += id }
                3 -> { drawings.leave(id); there -= id }
                4, 5 -> if (begins(id)) drew(id)
                6 -> views.keys.randomOrNull(random)?.let { n -> if (draws(id)?.n != n) { drawings.drew(id, n); drawings.gone(id, n); drawings.cannot(id, n) } }
                7 -> { drawings.rest(); drawings.goOn() }
                else -> wait(random.nextLong(3_000))
            }
            wait()
            val live = there.mapNotNull { one -> draws(one)?.also { look(one) }?.n }
            assertTrue(live.size <= Turns.MOST)
            assertTrue(views.filterKeys { it !in live }.values.all { it.ends == 1 } && views.filterKeys { it in live }.values.all { it.ends == 0 })
        }
        assertTrue("${views.size}", views.size > 200)
    }
}
