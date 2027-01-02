package app.score.companion.core

import app.score.companion.core.drawn.Turns
import app.score.companion.core.drawn.Turns.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnsTest {
    @Test
    fun `one begins after the other, the newest first, and one that hangs is given up alone`() {
        val turns = Turns()
        turns.enter(1, "one", false)
        turns.enter(2, "two", true)
        turns.enter(3, "hangs", true)
        assertEquals(listOf(State.BEGINS, State.WAITS, State.WAITS), (1..3).map(turns::stateOf))
        turns.drew(1)
        assertEquals(listOf(State.DRAWN, State.WAITS, State.BEGINS), (1..3).map(turns::stateOf))
        turns.ended()
        assertNull(turns.stateOf(3))
        assertEquals(listOf(State.WAITS, State.BEGINS), (1..2).map(turns::stateOf))
        // Scrolling away and back doesn't begin it again; the person does.
        turns.enter(4, "hangs", true)
        assertNull(turns.stateOf(4))
        turns.again("hangs")
        turns.enter(4, "hangs", true)
        assertEquals(State.WAITS, turns.stateOf(4))
    }

    @Test
    fun `when nobody was beginning, each page with scripts has one try more, and a drawing is never blamed`() {
        val turns = Turns()
        turns.enter(1, "page", true)
        turns.drew(1)
        turns.enter(2, "drawing", false)
        turns.drew(2)
        for (round in 1..2) {
            assertEquals(State.DRAWN, turns.stateOf(1))
            turns.ended()
            for (again in 1..2) listOf(1, 2).filter { turns.stateOf(it) == State.BEGINS }.forEach(turns::drew)
        }
        assertNull(turns.stateOf(1))
        assertEquals(State.DRAWN, turns.stateOf(2))
    }

    @Test
    fun `a page that hangs just after its first picture doesn't turn its neighbours into code`() {
        val turns = Turns()
        (1..5).forEach { turns.enter(it, "drawing $it", false) }
        turns.enter(6, "page", true)
        turns.drew(1)
        var ends = 0
        while (ends < 10) {
            if (turns.stateOf(6) == State.DRAWN) { ends++; turns.ended() }
            else turns.drew((1..6).firstOrNull { turns.stateOf(it) == State.BEGINS } ?: break)
            assertTrue((1..5).none { turns.stateOf(it) == null })
        }
        assertEquals(2, ends)
        assertNull(turns.stateOf(6))
        assertTrue((1..5).all { turns.stateOf(it) == State.DRAWN })
    }

    @Test
    fun `what was beginning beside a page is tried alone, and is given up when it ends again`() {
        val turns = Turns()
        turns.enter(1, "page", true)
        turns.drew(1)
        turns.enter(2, "hangs", true)
        turns.enter(3, "drawing", false)
        turns.ended()
        fun states() = (1..3).map(turns::stateOf)
        assertEquals(listOf(State.WAITS, State.BEGINS, State.WAITS), states())
        // Also over a pause, and nothing that comes now stands beside it.
        turns.rest()
        turns.goOn()
        turns.enter(4, "late", false)
        assertEquals(listOf(State.WAITS, State.BEGINS, State.WAITS), states())
        turns.ended()
        assertEquals(listOf(State.WAITS, null, State.WAITS), states())
        assertEquals(State.BEGINS, turns.stateOf(4))
        // It wasn't the page's fault: it has both its tries still.
        turns.leave(4)
        for (id in listOf(3, 1)) turns.drew(id)
        turns.ended()
        assertEquals(State.WAITS, turns.stateOf(1))
    }

    @Test
    fun `when the one that is tried alone goes away, the others go on`() {
        val turns = Turns()
        turns.enter(1, "page", true)
        turns.drew(1)
        turns.enter(2, "other", false)
        turns.ended()
        assertEquals(State.BEGINS, turns.stateOf(2))
        turns.leave(2)
        assertEquals(State.BEGINS, turns.stateOf(1))
    }

    @Test
    fun `off the screen nothing is drawn, and it comes back`() {
        val turns = Turns()
        turns.enter(1, "a", true)
        turns.drew(1)
        turns.rest()
        turns.enter(2, "b", true)
        assertEquals(listOf(State.WAITS, State.WAITS), listOf(1, 2).map(turns::stateOf))
        turns.goOn()
        assertEquals(State.BEGINS, turns.stateOf(2))
    }

    @Test
    fun `whatever happens, one begins at a time, few are live, and every good one near the end is drawn at last`() = forAll(3_000) { random ->
        val most = 1 + random.nextInt(4)
        val turns = Turns(most)
        // Two hang while they begin, one hangs once it is drawn, and the even ones have no scripts.
        val bad = setOf(3, 7)
        val late = 5
        fun hasScripts(id: Int) = id % 2 == 1
        val there = LinkedHashSet<Int>()
        fun check() {
            val states = there.mapNotNull(turns::stateOf)
            assertTrue(states.count { it == State.BEGINS } <= 1)
            assertTrue(states.count { it != State.WAITS } <= most)
            assertTrue(there.none { !hasScripts(it) && turns.stateOf(it) == null })
        }
        repeat(random.nextInt(60)) {
            val id = random.nextInt(10)
            when (random.nextInt(5)) {
                0, 1 -> { turns.enter(id, "$id", hasScripts(id)); there += id }
                2 -> { turns.leave(id); there -= id }
                3 -> if (id !in bad) turns.drew(id)
                else -> { turns.rest(); check(); turns.goOn() }
            }
            check()
        }
        // From here on only the bad ones end the process. It has to come to rest.
        var steps = 0
        while (true) {
            val begins = there.firstOrNull { turns.stateOf(it) == State.BEGINS }
            val isLate = late in there && turns.stateOf(late) == State.DRAWN
            if (begins == null && !isLate) break
            if (isLate || begins in bad) turns.ended() else turns.drew(checkNotNull(begins))
            check()
            assertTrue(++steps < 80)
        }
        val live = there.filter { turns.stateOf(it) != null }
        assertTrue(live.none { (it == late || it in bad) && turns.stateOf(it) == State.DRAWN })
        assertEquals(minOf(most, live.size), live.count { turns.stateOf(it) == State.DRAWN })
    }
}
