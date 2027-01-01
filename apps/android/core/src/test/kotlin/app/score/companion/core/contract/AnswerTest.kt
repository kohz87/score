package app.score.companion.core.contract

import app.score.companion.core.SoftApproval
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.Yes
import app.score.companion.core.answer.digestOf
import app.score.companion.core.answer.jobWords
import app.score.companion.core.answer.whyNotHere
import app.score.companion.core.api.Approval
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
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.LedgerStore
import app.score.companion.core.told.Pocket
import app.score.companion.core.told.Ring
import app.score.companion.core.told.Shade
import app.score.companion.core.told.Teller
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Answers and notifications against the real door: the server makes the cards, checks the signatures and tells what stands. */
class AnswerTest {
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
        private fun door(readMs: Long? = null) =
            Door(code.home, null, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, readMs ?: it.readMs, if (readMs == null) 60_000 else 0)) }, againMs = 50)
        private val api by lazy { ScoreApi(door()) }

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())
    private suspend fun signed(yes: Yes): ByteArray = (finger.sign(yes.bytes(api.hello().good().phone.id)) as Signed.Good).signature
    private suspend fun card(isIt: (Approval) -> Boolean): Approval {
        repeat(400) {
            api.waiting().good().items.filterIsInstance<Approval>().firstOrNull(isIt)?.let { return it }
            delay(25)
        }
        throw AssertionError("No card came")
    }
    private fun read(card: Approval) = (0..<Review.piecesOf(card)).fold(Review.of(card)) { review, piece -> review.saw(Glimpse(card.digest, piece, 0, 100, 300, 100, 20)) }
    private fun refusal(told: Told<Unit>) = (told as? Told.Refused)?.code ?: told.toString()

    @Test
    fun `a command - the app makes the same digest, the finger allows it once, and a second press does nothing`() = runBlocking {
        val agent = score.tell("danger").jsonObject["id"]!!.jsonPrimitive.content
        val card = card { it.agentId == agent }
        assertEquals("rm -rf build", card.command)
        assertEquals(card.digest, digestOf(card))
        assertNull(whyNotHere(card))
        assertNull(Review.of(card).yes(card))
        val yes = read(card).yes(card)!!
        assertEquals("not_signed", refusal(api.approve(yes, signed(Yes("another", yes.digest, null)))))
        assertEquals("changed", refusal(Yes(card.id, "0".repeat(64), null).let { api.approve(it, signed(it)) }))
        val signature = signed(yes)
        api.approve(yes, signature).good()
        assertEquals("conflict", refusal(api.approve(yes, signature)))
        assertEquals("conflict", refusal(api.refuse(card.id)))
    }

    @Test
    fun `the yes for the rest of the job - what it covers is Score's words, and neither yes counts as the other`() = runBlocking {
        val agent = score.tell("danger").jsonObject["id"]!!.jsonPrimitive.content
        val card = card { it.agentId == agent }
        assertEquals(card.digest, digestOf(card))
        val covers = jobWords(card)!!
        val once = read(card)
        assertNull(once.yesForJob(card))
        val review = once.saw(Glimpse(once.keyOf(once.pieces), once.pieces, 0, 100, 300, 100, 20))
        val (job, single) = review.yesForJob(card)!! to review.yes(card)!!
        assertEquals(covers, job.covers)
        assertEquals("not_signed", refusal(api.approve(job, signed(single))))
        assertEquals("not_signed", refusal(api.approve(single, signed(job))))
        assertEquals("changed", refusal(Yes(card.id, card.digest, null, "$covers and more").let { api.approve(it, signed(it)) }))
        api.approve(job, signed(job)).good()
        assertEquals("conflict", refusal(api.approve(job, signed(job))))
    }

    @Test
    fun `a list - only what is ticked is signed, then the server asks itself, and a No needs no finger`() = runBlocking {
        score.tell("mails 3")
        val card = card { it.list?.asks == "score" }
        assertEquals(card.digest, digestOf(card))
        val review = read(card).tick(card, 2, false)
        val yes = review.yes(card)!!
        assertEquals(listOf(1, 3), yes.ticked)
        assertEquals("not_signed", refusal(api.approve(Yes(yes.approvalId, yes.digest, listOf(1, 2, 3)), signed(yes))))
        api.approve(yes, signed(yes)).good()
        // What the connector's own server asks next is another card, and its own words are covered too.
        val theirs = card { it.list?.asks == "server" }
        assertEquals(theirs.digest, digestOf(theirs))
        api.refuse(theirs.id).good()
        assertEquals("conflict", refusal(api.refuse(theirs.id)))
    }

    private suspend fun firstTaskEnded() {
        fun now() = score.tell("tasks").jsonObject["tasks"]!!.jsonArray.first().jsonObject["status"]!!.jsonPrimitive.content
        repeat(400) { if (now() in listOf("done", "review")) return else delay(25) }
        throw AssertionError("It is ${now()}")
    }

    @Test
    fun `in the pocket it rings once, also after a new connection, and is gone when Score's page answers`() = runBlocking {
        val rang = CopyOnWriteArrayList<Ring>()
        val over = CopyOnWriteArrayList<String>()
        val shade = object : Shade {
            override val room = 40
            override fun count(all: Int, isLoud: Boolean) = Unit
            override fun show(rings: List<Ring>) { rang += rings }
            override fun takeDown(ids: List<String>) { over += ids }
        }
        val store = object : LedgerStore {
            var bytes: ByteArray? = null
            override fun read() = Ledger.read(bytes)
            override fun write(ledger: Ledger) { bytes = ledger.toBytes() }
        }
        val teller = Teller(store, shade)
        // The task that this Score begins with ends by itself; one that ends during the first look rings, and rightly so.
        firstTaskEnded()
        Pocket(door(600_000), teller).look()?.good()
        assertEquals("What waited before doesn't ring", emptyList<String>(), rang.map { it.id })
        suspend fun until(what: () -> Boolean) {
            repeat(400) { if (what()) return else delay(25) }
            throw AssertionError("It didn't come: ${rang.map { it.id }} $over")
        }
        val pocket = launch(Dispatchers.IO) { Pocket(door(600_000), teller).stay() }
        val agent = score.tell("danger").jsonObject["id"]!!.jsonPrimitive.content
        val id = "approval:${card { it.agentId == agent }.id}"
        until { rang.any { it.id == id } }
        val ring = rang.single { it.id == id }
        assertEquals("waits", ring.kind)
        assertNull("The person hides details", ring.notice!!.text)
        pocket.cancelAndJoin()
        Pocket(door(600_000), Teller(store, shade)).look()!!.good()
        assertEquals(1, rang.count { it.id == id })
        assertTrue(id !in over)
        score.tell("web deny")
        Pocket(door(600_000), Teller(store, shade)).look()!!.good()
        assertTrue(id in over)
        assertEquals(1, rang.count { it.id == id })
    }
}
