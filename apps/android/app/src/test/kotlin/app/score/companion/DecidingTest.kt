package app.score.companion

import app.score.companion.core.answer.Yes
import app.score.companion.core.answer.digestOf
import app.score.companion.core.api.Approval
import app.score.companion.core.api.About
import app.score.companion.core.api.Calls
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.core.told.Ledger
import app.score.companion.model.AppModel
import app.score.companion.core.keep.Way
import java.util.Random
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The person's yes and no, from the press to what Score hears. */
@OptIn(ExperimentalCoroutinesApi::class)
class DecidingTest : MadeUpLive() {
    private fun json(card: Approval) = card.run {
        val calls = list?.run { ""","list":{"asks":"$asks","server":"$server","tool":"$tool","calls":[${calls.joinToString(",") { """{"n":${it.n},"open":${it.open},"shown":"${it.shown}"}""" }}]}""" }.orEmpty()
        """{"kind":"approval","id":"$id","agentId":"$agentId","agentName":"$agentName","title":"$title","command":"$command","lines":["${lines.single()}"],"chatId":"c","at":"${this.at}","digest":"$digest"$calls${forJob?.let { ""","forJob":"$it"""" }.orEmpty()}}"""
    }
    private fun card(id: String = "a", command: String = "git push", list: Calls? = null) =
        MadeUp.signed(Approval(id, "lead", "lead", "Push it?", command, listOf("One line"), "c", list, at))
    private fun list(n: Int) = Calls("score", "Gmail", "trash", List(n) { Calls.Call(it, true, shown = "{$it}") })
    private val decided get() = asked.map { it.second }.filter { "/approvals/" in it }
    private val AppModel.says get() = inside.value.notice

    private fun TestScope.with(card: Approval): AppModel {
        waits = listOf(json(card))
        says = { if ("/approvals/" in it.path) ok("""{"state":"approved"}""").also { waits = emptyList() } else null }
        return start()
    }
    private fun AppModel.readAll(card: Approval) = repeat(1 + (card.list?.calls?.size ?: 0)) { deciding!!.saw(card.id, whole(card, it)) }

    @Test
    fun `read to the end, one yes is signed over the card and sent, and it is gone at once`() = test {
        val card = card()
        val model = with(card)
        model.deciding!!.approve("a")
        runCurrent()
        assertEquals("Read all of it first.", model.says)
        assertEquals(emptyList<Any>(), phone.signed)
        model.readAll(card)
        model.deciding!!.approve("a")
        model.deciding!!.approve("a")
        runCurrent()
        val (title, bytes) = phone.signed.single()
        assertEquals("Push it?", title)
        assertArrayEquals(Yes("a", digestOf(card), null).bytes(id), bytes)
        assertEquals(1, decided.size)
        assertEquals("Approved.", model.says)
        assertTrue(model.inside.value.waiting.isEmpty())
    }

    @Test
    fun `for the rest of the job - the finger is asked with what it covers, and that is signed and sent`() = test {
        val card = MadeUp.with(card(), "Exactly this command")
        val model = with(card)
        model.readAll(card)
        model.deciding!!.approve("a", forJob = true)
        runCurrent()
        assertEquals("Read all of it first.", model.says)
        model.deciding!!.saw("a", whole(model.inside.value.reviews.getValue("a").keyOf(1), 1))
        // Score says other words by now: nothing is signed, and only they have to be read again.
        waits = listOf(json(MadeUp.with(card(), "Every command")))
        model.deciding!!.approve("a", forJob = true)
        runCurrent()
        assertEquals("This changed since you read it. Look at it again.", model.says)
        assertEquals(0 to 0, phone.signed.size to decided.size)
        val review = model.inside.value.reviews.getValue("a")
        assertEquals(true to "Every command", review.isRead to review.forJob)
        model.deciding!!.saw("a", whole(review.keyOf(1), 1))
        model.deciding!!.approve("a", forJob = true)
        runCurrent()
        assertEquals("Allow for this job?" to "lead may do this without asking again:\nEvery command", phone.signed.single().first to phone.whys.single())
        assertArrayEquals(Yes("a", card.digest, null, "Every command").bytes(id), phone.signed.single().second)
        assertEquals("Allowed for this job." to 1, model.says to decided.size)
    }

    @Test
    fun `what changed, was answered or can't be asked about does nothing and says so`() = test {
        val model = with(card())
        model.readAll(card())
        waits = listOf(json(card(command = "rm -rf build")))
        model.deciding!!.approve("a")
        runCurrent()
        assertEquals("This changed since you read it. Look at it again.", model.says)
        // The new one isn't read, and the old reading counts for nothing.
        assertTrue(model.inside.value.reviews.getValue("a").run { isChanged && !isRead })
        // Nor does what the screen still tells of the old one.
        model.readAll(card())
        assertTrue(model.inside.value.reviews.getValue("a").read.isEmpty())
        model.readAll(card(command = "rm -rf build"))
        waits = emptyList()
        model.deciding!!.approve("a")
        runCurrent()
        assertEquals("This was answered already.", model.says)
        assertEquals(emptyList<Any>(), phone.signed)
        assertEquals(emptyList<String>(), decided)
    }

    @Test
    fun `without a network nothing is approved, nothing waits, and nothing is sent later`() = test {
        val model = with(card())
        model.readAll(card())
        isThere = false
        model.deciding!!.approve("a")
        model.deciding!!.refuse("a")
        runCurrent()
        assertTrue(model.says!!, model.says!!.endsWith("Nothing was approved."))
        assertEquals(emptyList<Any>(), phone.signed)
        isThere = true
        asked.clear()
        asksOf(300_000)
        assertEquals(emptyList<String>(), decided)
    }

    @Test
    fun `a no to the finger sends nothing, and a no to the card asks for no finger`() = test {
        val model = with(card())
        model.readAll(card())
        phone.asks = { Signed.Not(Failure(Why.NO_FINGER)) }
        model.deciding!!.approve("a")
        runCurrent()
        assertEquals("Nothing was approved." to emptyList<String>(), model.says to decided)
        phone.asks = { error("Nobody is asked") }
        model.deciding!!.refuse("a")
        runCurrent()
        assertEquals("Refused." to 1, model.says to decided.size)
    }

    @Test
    fun `when the answer gets lost, Score is asked what it has`() = test {
        val model = with(card())
        model.readAll(card())
        var arrives = false
        says = { if ("/approvals/" !in it.path) null else silence.also { if (arrives) waits = emptyList() } }
        model.deciding!!.approve("a")
        runCurrent()
        assertEquals("That didn’t arrive. It still waits, so press again.", model.says)
        arrives = true
        model.deciding!!.approve("a")
        runCurrent()
        assertEquals("It no longer waits: Score has an answer.", model.says)
    }

    @Test
    fun `an approval works after the system's question has kept the app off the screen for long`() = test {
        val model = with(card())
        model.readAll(card())
        phone.asks = { model.leftScreen(); delay(60_000); model.cameToScreen(); null }
        model.deciding!!.approve("a")
        asksOf(61_000)
        assertEquals(1, decided.size)
    }

    /** Any order of reading, ticking, changing, answering elsewhere, losing the network and pressing. */
    @Test
    fun `no yes reaches a card that wasn't read whole, in any order of events`() {
        var signings = 0
        for (seed in 0L until 150) test {
            val random = Random(seed)
            fun new() = card(command = if (random.nextBoolean()) "" else "run ${random.nextInt(3)}", list = if (random.nextInt(3) > 0) list(1 + random.nextInt(3)) else null)
            var real: Approval? = new()
            asked.clear(); isThere = true
            phone.signed.clear()
            val model = with(real!!)
            /** What the person really saw, by the digest of the card that stood there. */
            val seen = mutableSetOf<Pair<String, Int>>()
            says = { ask ->
                if ("/approvals/" in ask.path && "approve" in ask.json!!) {
                    val card = checkNotNull(real)
                    assertTrue(ask.json!!, card.digest in ask.json!!)
                    val pieces = 1 + (card.list?.calls?.size ?: 0)
                    assertTrue("seed $seed", (0 until pieces).all { card.digest to it in seen })
                    if (random.nextInt(4) == 0) silence else ok("""{"state":"approved"}""").also { real = null; waits = emptyList() }
                } else null
            }
            repeat(40) {
                val shown = model.inside.value.approval("a")
                when (random.nextInt(9)) {
                    0, 1, 2, 3 -> random.nextInt(4).let { n -> if (shown != null && n <= (shown.list?.calls?.size ?: 0)) { seen += shown.digest to n; model.deciding!!.saw("a", whole(shown, n)) } }
                    4 -> model.deciding!!.tick("a", random.nextInt(4), random.nextBoolean())
                    5 -> { real = if (random.nextInt(3) == 0) null else new(); waits = listOfNotNull(real?.let(::json)); if (random.nextBoolean()) event("changed", """{"what":"waiting","id":null}""") }
                    6 -> isThere = random.nextInt(4) > 0
                    7 -> asksOf(random.nextInt(4_000).toLong())
                    else -> model.deciding!!.approve("a")
                }
                runCurrent()
            }
            signings += phone.signed.size
        }
        assertTrue("$signings", signings > 40)
    }

    @Test
    fun `what the app reads and what the person opens takes its notification away`() = test {
        fun entry(id: String, kind: String, what: String) = Ledger.Entry(id, kind, About(what, id.substringAfter(':')), 1, true)
        phone.telling.ledger = Ledger("e", 1, listOf(entry("question:q", "waits", "question"), entry("approval:old", "waits", "approval"), entry("message:r", "message", "chat"), entry("done:t", "done", "task")), Ledger.Gap.NONE)
        val model = start()
        assertEquals(listOf("approval:old"), phone.telling.down)
        model.show(app.score.companion.model.Shown(chat = app.score.companion.model.ChatKey("r")))
        model.show(app.score.companion.model.Shown(task = "t"))
        runCurrent()
        assertEquals(listOf("approval:old", "message:r", "done:t"), phone.telling.down)
    }

    @Test
    fun `nothing runs in the pocket before the person chose, and the choice is stored first`() = test {
        val model = start()
        assertEquals(listOf<Way?>(null), phone.telling.ways)
        model.tellBy(Way.AT_ONCE)
        runCurrent()
        assertEquals(Way.AT_ONCE to Way.AT_ONCE, phone.link()!!.way to phone.telling.ways.last())
        model.leftScreen()
        assertEquals(false, phone.telling.isLooking)
        model.cameToScreen()
        runCurrent()
        assertEquals(true, phone.telling.isLooking)
        model.unlink()
        runCurrent()
        assertEquals(null, phone.telling.ways.last())
    }
}
