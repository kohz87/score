package app.score.companion.core

import app.score.companion.core.api.About
import app.score.companion.core.api.Notice
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Road
import app.score.companion.core.net.Told
import app.score.companion.core.talk.News
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.LedgerStore
import app.score.companion.core.told.Pocket
import app.score.companion.core.told.Ring
import app.score.companion.core.told.Shade
import app.score.companion.core.told.Step
import app.score.companion.core.told.Teller
import java.io.IOException
import java.net.URLDecoder
import kotlin.random.Random
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Each thing rings at most once, and is gone when it is answered: whatever breaks, dies or happens in between. */
class PocketTest {
    /** Score with its log: a wait begins or ends, or a task is done. It tells of a wait only while it waits, as the real one does. */
    private class Score(val random: Random) : Road {
        sealed interface Event { val id: String }
        class Began(override val id: String) : Event
        /** Something about it changed while it waits: Score tells it once more, under the same id. */
        class Again(override val id: String) : Event
        class Ended(override val id: String) : Event
        class Done(override val id: String) : Event

        var epoch = "one"
        val log = mutableListOf<Event>()
        var floor = 0
        var cut: () -> Boolean = { false }
        val waiting get() = log.fold(emptySet<String>()) { all, it -> when (it) { is Began -> all + it.id; is Ended -> all - it.id; is Again, is Done -> all } }
        private var n = 0

        fun happens() {
            val open = waiting
            log += when (random.nextInt(5)) {
                0 -> Done("done:${n++}")
                4 -> if (open.isEmpty()) Began("approval:${n++}") else Again(random.one(open.toList()))
                1, 2 -> if (open.isEmpty()) Began("approval:${n++}") else Ended(random.one(open.toList()))
                else -> Began("approval:${n++}")
            }
        }

        override suspend fun ask(ask: Ask): Attempt = throw AssertionError()
        override fun close() = Unit
        override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt {
            val asked = ask.query!!.split('&').associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
            assertEquals("1", asked["notices"])
            opened()
            // One line at a time, and it may break after any.
            fun say(vararg lines: String): Boolean = lines.all { line -> if (cut()) false else { hear(line); true } }
            val since = asked["since"]?.toInt()
            var at = since ?: log.size
            if (!say("event: hello", """data: {"epoch":"$epoch","seq":${log.size}}""", "")) return END
            if (since != null && (asked["epoch"] != epoch || since > log.size || since < floor)) {
                at = log.size
                if (!say("id: $at", "event: reset", """data: {"seq":$at}""", "")) return END
            }
            var stood: Set<String>? = null
            fun standing(seq: Int): Boolean {
                val now = waiting
                if (now == stood) return true
                stood = now
                val items = now.joinToString(",") { """{"id":"$it","about":{"what":"approval","id":"x"}}""" }
                return say("id: $seq", "event: standing", """data: {"items":[$items],"quiet":false}""", "")
            }
            var live = random.nextInt(12)
            while (true) {
                while (at < log.size) {
                    val event = log[at++]
                    val kind = if (event is Done) "done" else "waits"
                    if (event is Done || (event !is Ended && event.id in waiting)) {
                        // Together with what stands, once the phone has caught up: the number comes with the last of both.
                        val both = stood != null && waiting != stood
                        if (!both && !say("id: $at")) return END
                        if (!say("event: notice", """data: {"id":"${event.id}","kind":"$kind","title":"T","text":null,"about":{"what":"approval","id":"x"},"quiet":false}""", "")) return END
                    }
                    if (stood != null && !standing(at)) return END
                }
                if (!standing(at)) return END
                if (live-- == 0) return END
                happens()
            }
        }

        private companion object { val END = Attempt.Answer(200, false, "") }
    }

    private class Dies : RuntimeException()

    private class Phone(val random: Random, val most: Int = 40) : LedgerStore, Shade {
        var bytes: ByteArray? = null
        var dies = false
        val rang = mutableListOf<String>()
        val up = mutableSetOf<String>()
        /** Written down, and then the phone died before it could show them. */
        val lost = mutableSetOf<String>()
        /** Told without a sound of their own: there was no room, or it was shown when there was. */
        val held = mutableSetOf<String>()
        var counted = 0
        /** The person wiped some away: the app hears nothing of that, but there is room again. */
        override val room get() = most - up.size
        override fun count(all: Int, isLoud: Boolean) { counted = all }
        override fun read() = Ledger.read(bytes)
        override fun write(ledger: Ledger) {
            if (dies && random.nextInt(60) == 0) throw IOException("Full")
            val before = read().entries.map { it.id }.toSet()
            bytes = ledger.toBytes()
            held += ledger.entries.filter { it.isHeld }.map { it.id }
            if (dies && random.nextInt(12) == 0) {
                lost += ledger.entries.filter { it.isOpen }.map { it.id } - before
                throw Dies()
            }
        }
        override fun show(rings: List<Ring>) {
            // Score's own are never quiet here: those are the ones shown again after a restart.
            rang += rings.filterNot { it.isQuiet }.map { it.id }
            up += rings.map { it.id }
            assertTrue("More than the drawer holds", up.size <= most)
        }
        override fun takeDown(ids: List<String>) { up -= ids.toSet() }
    }

    @Test
    fun `any order of events, broken connections, deaths and answers - each thing rings once at most, and what is over is gone`() {
        var (rings, gone, deaths, resets) = listOf(0, 0, 0, 0)
        var (tight, promoted) = 0 to 0
        forAll(2_000) { random ->
            val score = Score(random)
            val phone = Phone(random, random.one(listOf(2, 40)))
            repeat(random.nextInt(5)) { score.happens() }
            val atFirst = score.waiting
            var teller = Teller(phone, phone)
            var first: Int? = null
            var isReset = false
            var deathly = false
            fun connect(whole: Boolean) = runBlocking {
                score.cut = if (whole) ({ false }) else ({ random.nextInt(40) == 0 })
                phone.dies = !whole
                val door = Door(listOf(Address("10.0.0.1", 1)), null, { score })
                try {
                    Pocket(door, teller).look()
                } catch (_: IOException) {
                } catch (_: Dies) {
                    deaths += 1
                    deathly = true
                    teller = Teller(phone, phone)
                    // The app alone, whose notifications stay, or the whole phone, whose notifications are gone.
                    if (random.nextBoolean()) {
                        phone.up.clear()
                        phone.counted = 0
                        runBlocking { try { teller.step(Ledger::restarted) } catch (_: Exception) { teller = Teller(phone, phone) } }
                    }
                }
                if (first == null && Ledger.read(phone.bytes).gap == Ledger.Gap.NONE) first = score.log.size
            }
            repeat(random.nextInt(1, 12)) {
                repeat(random.nextInt(4)) { score.happens() }
                when (random.nextInt(12)) {
                    0 -> { score.floor = score.log.size; resets += 1; isReset = true }
                    1 -> { score.epoch += "x"; resets += 1; isReset = true }
                    // The app reads what waits, and that answer may be older than what the pocket has heard since.
                    2 -> {
                        val (asOf, was) = score.log.size to score.waiting
                        if (random.nextBoolean()) connect(false)
                        runBlocking { try { teller.step { it.read(was, asOf.toLong()) } } catch (_: IOException) { } catch (_: Dies) { deathly = true; teller = Teller(phone, phone) } }
                    }
                }
                connect(false)
                assertEquals("twice", phone.rang.toSet().size, phone.rang.size)
            }
            // At last a connection that holds, on a phone that can write.
            connect(true)
            assertEquals("twice", phone.rang.toSet().size, phone.rang.size)
            assertTrue("over and still there", phone.up.filter { it.startsWith("approval") }.all { it in score.waiting })
            // What waits has rung, but what waited already when this phone began, and what was lost with a death.
            val missing = score.waiting - phone.rang.toSet() - phone.lost - phone.held
            assertTrue("$missing", missing.all { id -> id in atFirst || score.log.indexOfFirst { it.id == id } < (first ?: Int.MAX_VALUE) })
            if (!isReset && first != null) {
                val done = score.log.drop(first).filterIsInstance<Score.Done>().map { it.id }.toSet() - phone.rang.toSet() - phone.lost - phone.held
                assertEquals(emptySet<String>(), done)
            }
            // What the ledger calls told stands there or was wiped away, what is held is counted, and nothing is held while there is room.
            val ledger = Ledger.read(phone.bytes)
            val held = ledger.entries.filter { it.isHeld }.map { it.id }.toSet()
            assertTrue("told and never shown", ledger.entries.filter { it.up }.map { it.id }.toSet().let { all -> all == phone.up || deathly })
            assertTrue("held and shown", held.none { it in phone.up })
            assertEquals(if (held.isEmpty()) 0 else (held + ledger.open.map { it.id }.filter { it.startsWith("approval") }).size, phone.counted)
            assertTrue("held though there is room", held.isEmpty() || phone.room <= 0)
            if (held.isNotEmpty()) tight += 1
            promoted += phone.held.count { it in phone.up }
            rings += phone.rang.size
            gone += phone.rang.count { it.startsWith("approval") && it !in score.waiting }
        }
        assertTrue("$rings $gone $deaths $resets", minOf(rings, gone, deaths, resets) > 500)
        assertTrue("$tight $promoted", minOf(tight, promoted) > 100)
    }

    private fun notice(id: String, kind: String = "waits") = News.Told(Notice(id, kind, "T", null, About("approval", "x")))

    @Test
    fun `a full ledger forgets what is over first, and keeps what stands`() {
        var ledger = Ledger(gap = Ledger.Gap.NONE)
        ledger = ledger.take(listOf(notice("old")), Mark("e", 1)).ledger
        for (n in 2L..2_500) {
            ledger = ledger.take(listOf(notice("n$n", "done")), Mark("e", n)).ledger
            ledger = ledger.seen { it.id == "n$n" }.ledger
        }
        assertEquals(Ledger.MOST, ledger.entries.size)
        assertEquals(listOf("old"), ledger.open.map { it.id })
        assertEquals(ledger, Ledger.read(ledger.toBytes()))
        assertEquals(Ledger(), Ledger.read("no".encodeToByteArray()))
        // Not a word of what was told lies on the phone.
        assertFalse("\"T\"" in ledger.toBytes().decodeToString())
    }

    @Test
    fun `after a restart of the phone what waits is shown again without a sound, and the rest isn't`() {
        val told = Ledger(gap = Ledger.Gap.NONE).take(listOf(notice("a"), notice("d", "done")), Mark("e", 1)).ledger
        val step = told.restarted()
        assertEquals(listOf("a" to true), step.rings.map { it.id to it.isQuiet })
        assertEquals(listOf("a"), step.ledger.open.map { it.id })
    }

    /** Android's drawer takes 50 of one app, and says nothing of the rest. */
    @Test
    fun `beyond the room of the drawer things are held and counted, and shown without a sound as others go`() = runBlocking {
        val phone = Phone(Random(1), most = 3)
        val teller = Teller(phone, phone)
        teller.step { Step(it.copy(gap = Ledger.Gap.NONE)) }
        teller.step { it.take(listOf(notice("d", "done")) + List(5) { n -> notice("w$n") }, Mark("e", 1)) }
        assertEquals(setOf("w0", "w1", "w2") to 6, phone.up to phone.counted)
        assertEquals(phone.up, teller.now().entries.filter { it.up }.map { it.id }.toSet())
        // Answered elsewhere, one that stands there and one that is held.
        teller.step { it.read(setOf("w0", "w2", "w3"), 1) }
        assertEquals(setOf("w0", "w2", "w3") to 4, phone.up to phone.counted)
        assertEquals(listOf("w0", "w1", "w2"), phone.rang)
        teller.step { all -> all.seen { it.id == "w0" } }
        assertEquals(setOf("d", "w2", "w3") to 0, phone.up to phone.counted)
        // Started anew, the phone shows again what waits, as many as fit.
        repeat(4) { n -> teller.step { it.take(listOf(notice("x$n")), Mark("e", 2)) } }
        phone.up.clear()
        teller.step(Ledger::restarted)
        assertEquals(3 to 6, phone.up.size to phone.counted)
        teller.forget()
        assertEquals(emptySet<String>() to 0, phone.up to phone.counted)
    }

    @Test
    fun `the pocket goes on until Score removes the phone, tries more and more seldom, and another network hurries it`() = runBlocking {
        var calls = 0
        val open = CompletableDeferred<Unit>()
        val never = CompletableDeferred<Unit>()
        val road = object : Road {
            override suspend fun ask(ask: Ask): Attempt = throw AssertionError()
            override fun close() = Unit
            override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt {
                if (calls++ == 0) {
                    opened()
                    open.complete(Unit)
                    // Dead, and nobody says so.
                    never.await()
                }
                return Attempt.Answer(401, true, """{"error":{"code":"not_linked","message":"No."}}""")
            }
        }
        val phone = Phone(Random(1))
        val pocket = Pocket(Door(listOf(Address("10.0.0.1", 1)), null, { road }), Teller(phone, phone))
        val states = mutableListOf<Boolean>()
        open.invokeOnCompletion { pocket.hurry() }
        assertEquals(Told.Removed, pocket.stay { states += it })
        assertEquals(2, calls)
        assertEquals(listOf(true, false, false), states)
        assertEquals(listOf(0.seconds, 1.seconds, 60.seconds, 5.minutes), listOf(0, 1, 10, 11).map(Pocket::waitOf))
    }
}
