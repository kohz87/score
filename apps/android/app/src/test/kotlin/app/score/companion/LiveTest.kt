package app.score.companion

import app.score.companion.core.api.Question
import app.score.companion.core.net.Attempt
import app.score.companion.model.At
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Shown
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the app asks of Score, and when: by the stream, without it, and not at all once nobody looks. */
@OptIn(ExperimentalCoroutinesApi::class)
class LiveTest : MadeUpLive() {
    @Test
    fun `while the stream is there nothing is read by the clock, and a change reads what it changed`() = test {
        val model = start()
        assertTrue(model.inside.value.connection is Connection.Here)
        assertEquals(emptyList<String>(), asksOf(3_600_000))
        assertEquals(1, streams)
        event("changed", """{"what":"waiting","id":null}""")
        assertEquals(setOf("GET /waiting", "GET /home"), asksOf(10_000).toSet())
        words = "Second."
        event("changed", """{"what":"chat","id":"c"}""")
        asksOf(10_000)
        assertEquals("Second.", model.words())
        // Tasks aren't on the screen of a room, so nobody reads them.
        model.show(Shown(At.CHATS, ChatKey("r")))
        asksOf(10_000)
        event("changed", """{"what":"task","id":"x"}""")
        // What it needs of the person stands in the bell, wherever they are.
        assertEquals(setOf("GET /home", "GET /waiting"), asksOf(10_000).toSet())
        model.show(Shown(At.TASKS))
        assertTrue("GET /tasks" in asksOf(10_000))
        model.leftScreen()
    }

    @Test
    fun `an answer appears while it is written, without a question for each word`() = test {
        isWriting = true
        words = "The"
        val model = start()
        for (word in listOf(" index", " was", " slow.")) event("text", """{"chatId":"c","messageId":"m1","append":"$word"}""")
        assertEquals(emptyList<String>(), asksOf(1_000))
        assertEquals("The index was slow.", model.words())
        model.leftScreen()
    }

    @Test
    fun `many changes at once are read a few times, not each`() = test {
        val model = start()
        val from = asked.size
        repeat(300) { event("changed", """{"what":"chat","id":"c"}"""); advanceTimeBy(100) }
        // Half a minute, a second between two readings of the messages and three between those of the list.
        val all = asked.drop(from).map { it.second }
        assertTrue("$all", all.count { "/messages" in it } in 25..31)
        assertTrue("$all", all.count { it == "GET /chats" } in 8..11)
        model.leftScreen()
    }

    @Test
    fun `without a stream all is read every thirty seconds`() = test {
        hasStream = false
        val model = start()
        val asks = asksOf(300_000).count { it == "GET /home" }
        assertTrue("$asks", asks in 10..14)
        // It comes back by itself.
        hasStream = true
        asksOf(120_000)
        assertEquals(emptyList<String>(), asksOf(600_000))
        model.leftScreen()
    }

    @Test
    fun `off the screen nothing is asked and no stream is open`() = test {
        val model = start()
        model.leftScreen()
        val (asks, open) = asked.size to streams
        event("changed", """{"what":"waiting","id":null}""")
        advanceTimeBy(24 * 3_600_000L)
        assertEquals(asks to open, asked.size to streams)
        model.cameToScreen()
        runCurrent()
        assertEquals(open + 1, streams)
        model.leftScreen()
    }

    @Test
    fun `an answer to a question goes once, and the card goes with it`() = test {
        val model = start()
        val question = model.inside.value.waiting.single() as Question
        val from = asked.size
        repeat(2) { model.talking!!.answer(question, listOf("B")) }
        runCurrent()
        assertEquals(1, asked.drop(from).count { it.second == "POST /waiting/questions/q" })
        assertEquals("Answered.", model.inside.value.notice)
        model.leftScreen()
    }

    @Test
    fun `Score is told once that the newest was seen, and only when it counts it as new`() = test {
        val model = start()
        model.talking!!.seen("c", "m1")
        runCurrent()
        assertTrue(asked.none { it.second.endsWith("/read") })
        unread = 2
        event("changed", """{"what":"chats","id":null}""")
        asksOf(5_000)
        repeat(3) { model.talking!!.seen("c", "m1") }
        runCurrent()
        assertEquals(1, asked.count { it.second.endsWith("/read") })
        model.leftScreen()
    }

    @Test
    fun `an agent is added once, however fast the finger is, and what went wrong is said`() = test {
        val model = start()
        repeat(3) { model.talking!!.add("c", "m1", "designer") }
        val asks = asksOf(10_000)
        assertEquals(1, asks.count { it == "POST /chats/c/messages/m1/add" })
        assertTrue("$asks", "GET /chats/c/messages" in asks)
        says = { ask -> if (ask.path.endsWith("/add")) Attempt.Answer(409, true, """{"error":{"code":"conflict","message":"Nobody can be added to this chat."}}""") else null }
        model.talking!!.add("c", "m1", "designer")
        asksOf(1_000)
        assertEquals("Nobody can be added to this chat.", model.inside.value.notice)
        assertTrue(model.inside.value.adding.isEmpty())
        model.leftScreen()
    }
}
