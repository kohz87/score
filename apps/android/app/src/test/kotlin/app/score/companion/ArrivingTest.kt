package app.score.companion

import app.score.companion.core.api.About
import app.score.companion.core.keep.Way
import app.score.companion.core.told.Ledger
import app.score.companion.model.AppModel
import app.score.companion.model.At
import app.score.companion.model.CameFor
import app.score.companion.model.Connection
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Shown
import app.score.companion.model.noticeIdOf
import kotlin.random.Random
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the banner tells of: what began to wait while the person looks, and nothing else. */
@OptIn(ExperimentalCoroutinesApi::class)
class ArrivingTest : MadeUpLive() {
    private fun asking(id: String) = question.replace("\"id\":\"q\"", "\"id\":\"$id\"")
    private fun TestScope.wait(vararg ids: String) {
        waits = ids.map(::asking)
        event("changed", """{"what":"waiting","id":null}""")
        asksOf(5_000)
    }
    private val AppModel.fresh get() = inside.value.arrived.map(::noticeIdOf).toSet()

    @Test
    fun `what waited when the app was opened isn't told, what comes then is, by every way of being told`() = test {
        for (way in Way.entries) {
            waits = listOf(question)
            val model = start()
            model.tellBy(way)
            asksOf(1_000)
            assertEquals(emptySet<String>(), model.fresh)
            wait("q", "a")
            assertEquals("$way", setOf("question:a"), model.fresh)
            // Answered on the web.
            wait("q")
            assertEquals(emptySet<String>(), model.fresh)
            // And asked anew.
            wait("q", "a", "b")
            assertEquals(setOf("question:a", "question:b"), model.fresh)
            model.leftScreen()
            assertEquals(emptySet<String>(), model.fresh)
        }
    }

    @Test
    fun `pausing an agent, and a page that Score takes too long over, take nothing of what came away`() = test {
        val agents = { at: String -> """{"everyonePausedAt":null,"items":[{"id":"a","name":"a","role":"","color":"#aabbcc","shape":"ball","pausedAt":$at,"runsOn":"m","model":{"providerId":"p","model":"m"},"changedAt":null}]}""" }
        says = {
            when {
                it.path.endsWith("/models") -> { delay(8_000); silence }
                it.path.endsWith("/settings/agents") -> ok(agents("null"))
                it.path.endsWith("/pause") -> ok("""{"agents":${agents("\"2026-12-27T08:00:00Z\"")},"left":[]}""")
                else -> null
            }
        }
        val model = start()
        model.show(Shown(At.YOU, page = Page(PageKind.MODEL, "a")))
        asksOf(20_000)
        wait("q", "a")
        model.settling!!.pause("a")
        asksOf(1_000)
        assertEquals(setOf("question:a"), model.fresh)
        asksOf(20_000)
        assertEquals(setOf("question:a"), model.fresh)
        assertTrue(model.inside.value.connection is Connection.Here)
    }

    @Test
    fun `Look goes the way of a notification, and once the bell was seen nothing is told again`() = test {
        val model = start()
        wait("q", "a")
        model.arriving.look("question:a")
        runCurrent()
        assertEquals("question:a" to "waits", model.inside.value.cameFor?.run { id to kind })
        assertEquals(emptySet<String>(), model.fresh)
        model.arrived()
        runCurrent()
        assertNull(model.inside.value.cameFor)
        wait("a", "q")
        assertEquals(emptySet<String>(), model.fresh)
    }

    @Test
    fun `what came last is first, a task too, and leaving the app forgets where Look was to lead`() = test {
        val task = """{"kind":"other","id":"st_1","text":"A task waits.","chatId":null}"""
        val model = start()
        wait("q", "a")
        waits = listOf(question, asking("a"), task)
        event("changed", """{"what":"waiting","id":null}""")
        asksOf(5_000)
        val (first, second) = model.inside.value.arrived.map(::noticeIdOf)
        assertTrue(first, "st_1" in first)
        assertEquals("question:a", second)
        model.arriving.look(first)
        model.leftScreen()
        runCurrent()
        assertNull(model.inside.value.cameFor)
        // What a notification opened stays: Android stops the app's screen for a moment then.
        val pressed = CameFor("question:q", Ledger.WAITS, About("other", "q"), java.time.Instant.EPOCH)
        phone.telling.cameFor.value = pressed
        model.leftScreen()
        runCurrent()
        assertEquals(pressed, model.inside.value.cameFor)
    }

    @Test
    fun `a time without Score hides nothing that came in it`() = test {
        val model = start()
        isThere = false
        lines.close()
        advanceTimeBy(60_000)
        lines = kotlinx.coroutines.channels.Channel(kotlinx.coroutines.channels.Channel.UNLIMITED)
        waits = listOf(question, asking("a"))
        isThere = true
        asksOf(120_000)
        assertEquals(setOf("question:a"), model.fresh)
    }

    @Test
    fun `in any order of coming, going, looking and leaving, only what is new since the last look at Score's list is told`() = test {
        repeat(20) { seed ->
            val random = Random(seed)
            var there = setOf("q")
            waits = there.map(::asking)
            val model = start()
            var fresh = emptySet<String>()
            repeat(25) { step ->
                when (random.nextInt(6)) {
                    0 -> { model.arriving.seen(); fresh = emptySet() }
                    1 -> {
                        model.leftScreen()
                        there = there + "away$step"
                        waits = there.map(::asking)
                        lines = kotlinx.coroutines.channels.Channel(kotlinx.coroutines.channels.Channel.UNLIMITED)
                        model.cameToScreen()
                        asksOf(5_000)
                        fresh = emptySet()
                    }
                    else -> {
                        val next = (there + "n${random.nextInt(8)}").filterTo(LinkedHashSet()) { random.nextInt(4) > 0 }
                        fresh = fresh.intersect(next) + (next - there)
                        there = next
                        wait(*next.toTypedArray())
                    }
                }
                assertEquals("seed $seed step $step", fresh.map { "question:$it" }.toSet(), model.fresh)
            }
            model.leftScreen()
        }
        assertTrue(asked.isNotEmpty())
    }

    @Test
    fun `who doesn't want to be interrupted by what waits isn't`() = test {
        says = { ask -> if (ask.path.endsWith("/device")) ok("""{"id":"$id","name":"x","linkedAt":"$at","approves":true,"settings":${settings.replace("\"waits\":true", "\"waits\":false")}}""") else null }
        val model = start()
        wait("q", "a")
        assertEquals(emptySet<String>(), model.fresh)
        assertEquals(2, model.inside.value.waiting.size)
    }
}
