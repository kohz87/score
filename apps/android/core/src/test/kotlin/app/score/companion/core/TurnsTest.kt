package app.score.companion.core

import app.score.companion.core.drawn.Turns
import app.score.companion.core.drawn.Turns.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnsTest {
    @Test
    fun `one begins after the other, the newest first, and one that hangs is given up alone`() {
        val turns = Turns()
        turns.enter(1, "one", true)
        turns.enter(2, "two", true)
        turns.enter(3, "hangs", true)
        assertEquals(listOf(State.BEGINS, State.WAITS, State.WAITS), (1..3).map(turns::stateOf))
        turns.drew(1)
        assertEquals(listOf(State.DRAWN, State.WAITS, State.BEGINS), (1..3).map(turns::stateOf))
        turns.ended()
        assertNull(turns.stateOf(3))
        assertTrue(turns.isGivenUp("hangs"))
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
            assertFalse(turns.isGivenUp("page"))
            turns.ended()
            for (again in 1..2) listOf(1, 2).filter { turns.stateOf(it) == State.BEGINS }.forEach(turns::drew)
        }
        assertTrue(turns.isGivenUp("page"))
        assertFalse(turns.isGivenUp("drawing"))
        assertEquals(State.DRAWN, turns.stateOf(2))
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
        val bad = setOf("3", "7")
        val there = LinkedHashSet<Int>()
        fun check() {
            val states = there.mapNotNull(turns::stateOf)
            assertTrue(states.count { it == State.BEGINS } <= 1)
            assertTrue(states.count { it != State.WAITS } <= most)
            assertTrue(there.none { turns.isGivenUp("$it") && turns.stateOf(it) != null })
        }
        repeat(random.nextInt(60)) {
            val id = random.nextInt(10)
            when (random.nextInt(5)) {
                0, 1 -> { turns.enter(id, "$id", true); there += id }
                2 -> { turns.leave(id); there -= id }
                3 -> if ("$id" !in bad) turns.drew(id)
                else -> { turns.rest(); check(); turns.goOn() }
            }
            check()
        }
        // From here on only the bad ones hang, each until its time is over.
        repeat(40) {
            val begins = there.firstOrNull { turns.stateOf(it) == State.BEGINS } ?: return@repeat
            if ("$begins" in bad) turns.ended() else turns.drew(begins)
            check()
        }
        val live = there.filter { turns.stateOf(it) != null }
        assertTrue(live.none { "$it" in bad && turns.stateOf(it) == State.DRAWN })
        assertEquals(minOf(most, live.size), live.count { turns.stateOf(it) == State.DRAWN })
        assertTrue(there.none { "$it" !in bad && turns.isGivenUp("$it") })
    }
}
