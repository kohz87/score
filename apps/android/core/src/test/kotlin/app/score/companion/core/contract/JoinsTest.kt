package app.score.companion.core.contract

import app.score.companion.core.api.Approval
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.gaveOutWords
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.softIdentity
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What Score has learned since the app began: cards with calls, tasks with a time, agents that aren't in the room. */
class JoinsTest {
    companion object {
        private val started = lazy { RealScore() }
        private val score by started
        private val api by lazy {
            val identity = softIdentity()
            val code = (readLinkCode(score.tell("code").jsonObject["code"]!!.jsonPrimitive.content) as Scanned.Good).code
            val end = runBlocking { Linker(identity, "x", null, againMs = 50).link(code) { score.tell("confirm $it") } }
            check(end == null) { "$end" }
            ScoreApi(Door(code.home, null, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, it.readMs)) }, againMs = 50))
        }

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())
    private fun idOf(word: String) = score.tell(word).jsonObject["id"]!!.jsonPrimitive.content

    @Test
    fun `every call of a card is read, with what it is about`() = runBlocking {
        score.tell("mails 3")
        var card: Approval? = null
        repeat(400) {
            card = card ?: api.waiting().good().items.filterIsInstance<Approval>().firstOrNull { it.list != null }
            if (card == null) delay(25)
        }
        val list = checkNotNull(card?.list) { "No card came" }
        assertEquals(listOf("Gmail", "trash_thread", "score"), listOf(list.server, list.tool, list.asks))
        assertEquals(listOf(1, 2, 3), list.calls.map { it.n })
        assertTrue(list.calls.all { it.open && it.names.single().run { what.isNotBlank() && "@" in who!! && day != null } })
        assertNull(list.yes)
        assertEquals("", card.command)
    }

    @Test
    fun `an agent outside the room joins by one press, however often it is sent`() = runBlocking {
        val room = idOf("room small")
        val sent = api.send(api.sending(room, UUID.randomUUID().toString(), "@designer look at this", emptyList(), null, false)).good()
        suspend fun line() = api.messages(room, null, 10).good().items.first { it.id == sent.id }.parts.filterIsInstance<OtherPart>().single { it.add != null }
        val before = line()
        assertTrue(before.text, "isn’t in this room" in before.text)
        assertEquals("designer" to true, before.add?.run { agentId to isOpen })
        repeat(2) { api.add(room, sent.id, "designer").good() }
        assertEquals(false, line().add?.isOpen)
        assertTrue("designer" in api.chats().good().items.first { it.id == room }.members)
        assertTrue(api.add(room, sent.id, "reviewer") is Told.Refused)
    }

    @Test
    fun `a task that asks for its Start says why, whose work it holds up, and what a finished one brought`() = runBlocking {
        val id = idOf("gives")
        val task = api.tasks().good().items.first { it.id == id }
        assertEquals(listOf("needs_you", "Waits for you"), listOf(task.column, task.note))
        assertEquals(listOf("start", "Waits for you"), task.need?.run { listOf(kind, words) })
        assertEquals(listOf("Start", "Leave it"), task.need?.buttons?.map { it.label })
        assertEquals(task.need?.why, task.said)
        val line = api.waiting().good().items.filterIsInstance<OtherWaiting>().single { it.id == "start:$id" }
        assertEquals(task.title, line.task?.title)
        assertEquals(listOf("Start", "Leave it"), line.task?.need?.buttons?.map { it.label })
        val parent = api.tasks().good().items.single { it.gaveOut.isNotEmpty() }
        val zone = ZoneId.of("UTC")
        assertEquals("doing", parent.column)
        assertEquals("Waits for ${task.key}, which needs you.", gaveOutWords(parent.gaveOut, LocalDateTime.now(zone), zone))
        assertEquals("Plan B is cheaper.", api.task(idOf("finished Plan B is cheaper.")).good().said)
        assertEquals("It is done. Nothing was written about it.", api.task(idOf("finished")).good().said)
    }

    @Test
    fun `a task says in words when it starts`() = runBlocking {
        val id = idOf("later")
        val task = api.tasks().good().items.first { it.id == id }
        val zone = ZoneId.of("UTC")
        assertEquals("todo", task.column)
        val words = task.start?.words(LocalDateTime.now(zone), zone)
        assertTrue("$words", Regex("Tomorrow \\d{1,2}:\\d\\d").matches(words.orEmpty()))
    }
}
