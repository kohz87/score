package app.score.companion.core.contract

import app.score.companion.core.SoftApproval
import app.score.companion.core.answer.AgentsYes
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.link.LinkCode
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.Signed
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.softIdentity
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reports and the agents' settings against the real door: what Score says is read, and its signature check knows this app's bytes. */
class SettingsTest {
    companion object {
        private val started = lazy { RealScore() }
        private val score by started
        private val identity = softIdentity()
        private val finger = SoftApproval()
        private val code: LinkCode by lazy {
            val code = (readLinkCode(score.tell("code").jsonObject["code"]!!.jsonPrimitive.content) as Scanned.Good).code
            val end = runBlocking { Linker(identity, "x", finger, againMs = 50).link(code) { score.tell("confirm $it") } }
            check(end == null) { "$end" }
            code
        }
        private val api by lazy {
            ScoreApi(Door(code.home, null, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, it.readMs)) }, againMs = 50))
        }

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())
    private fun refusal(told: Told<*>) = (told as? Told.Refused)?.code ?: told.toString()
    private suspend fun signed(yes: AgentsYes) = (finger.sign(yes.bytes(api.hello().good().phone.id)) as Signed.Good).signature
    private suspend fun send(yes: AgentsYes, signedAs: AgentsYes = yes) = api.agents(yes, signed(signedAs))
    private suspend fun helper() = checkNotNull(api.agentsSettings().good().find("helper"))

    @Test
    fun `the three ranges of Reports are read, and one that Score doesn't know is refused`() = runBlocking {
        for (range in listOf("today", "7d", "4w")) {
            val report = api.report(range, "Asia/Singapore").good()
            assertEquals(range, report.range)
            assertEquals(when (range) { "today" -> report.bars.size; "7d" -> 7; else -> 4 }, report.bars.size)
        }
        assertEquals("bad_request", refusal(api.report("7d", "Nowhere/City")))
        assertEquals("bad_request", refusal(api.report("year", "UTC")))
    }

    @Test
    fun `a connection that says nothing doesn't make Score look gone, and the models of the others come`() = runBlocking<Unit> {
        api.hello().good()
        score.tell("mute on")
        try {
            val from = System.nanoTime()
            val models = api.models("helper").good()
            assertTrue((System.nanoTime() - from) / 1_000_000 < 6_000)
            assertTrue(models.items.isNotEmpty())
            assertTrue("${models.unread}", "The mute one" in models.unread)
            api.hello().good()
        } finally {
            score.tell("mute off")
        }
    }

    @Test
    fun `Pause, Resume and another model go through, each only for what was seen and with its own signature`() = runBlocking {
        api.pause("helper", null).good()
        val since = checkNotNull(helper().pausedAt)
        val name = helper().name
        assertEquals("changed", refusal(api.pause("helper", null)))
        assertEquals("not_signed", refusal(send(AgentsYes.Resume("helper", name, since), AgentsYes.ResumeAll(since))))
        send(AgentsYes.Resume("helper", name, since)).good()
        assertNull(helper().pausedAt)

        val all = api.pauseAll(null).good().agents
        assertTrue(all.items.all(all::isPaused))
        assertNull(send(AgentsYes.ResumeAll(checkNotNull(all.everyonePausedAt))).good().agents.everyonePausedAt)

        val models = api.models("helper").good()
        val (from, seen) = helper().run { checkNotNull(model) to checkNotNull(changedAt) }
        val other = models.items.first { it.choice != from && !it.fallback }
        val after = send(AgentsYes.Model("helper", name, other.label, seen, from, other.choice)).good().agents.find("helper")
        assertEquals(other.choice, after?.model)
        assertEquals("changed", refusal(send(AgentsYes.Model("helper", name, other.label, seen, from, other.choice))))
        assertNotNull(api.report("today", "UTC").good())
        assertEquals("not_found", refusal(api.pause("nobody", null)))
    }
}
