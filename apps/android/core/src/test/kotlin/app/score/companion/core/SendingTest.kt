package app.score.companion.core

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Road
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.talk.Back
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.LOOK_AT_THIS
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Outbox
import app.score.companion.core.talk.messageIdOf
import app.score.companion.core.talk.nextOf
import java.io.File
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** How what waits goes to Score: in the order of its chat, and never waiting for another one. */
class SendingTest {
    @get:Rule
    val temporary = TemporaryFolder()
    private var now = 1_000_000_000_000L
    private val score = MadeUpScore(null) { now }
    private val api = apiOf(score)
    private val vault by lazy { Vault(File(temporary.root, "files")) }
    private lateinit var outbox: Outbox
    private val sending get() = outbox.sending

    private fun apiOf(road: Road) = ScoreApi(Door(listOf(Address("10.0.0.1", 1)), null, { road }, againMs = 0))
    private val sealer = SoftSealer(Random(1))

    @Before
    fun starts() = runBlocking {
        outbox = Outbox(SealedFile(File(temporary.root, "outbox"), sealer, 1_000_000), vault, { now }, Dispatchers.Unconfined)
        assertTrue(outbox.open())
    }

    private fun encloses(n: Int = 10): Enclosed {
        val id = UUID.randomUUID().toString()
        val stored = vault.put(id, ByteArray(n).inputStream(), 1_000_000)
        return Enclosed(id, "a.bin", null, stored.size, false, stored.key)
    }

    private fun letter(chat: String, text: String, vararg files: Enclosed) = Letter(UUID.randomUUID().toString(), chat, text, now, files = files.toList())
    private fun made() = score.made.map { it.text }
    private fun waits() = outbox.letters.value.map { it.text }

    @Test
    fun `what Score refuses waits with its sentence and holds up only its own chat`() = runBlocking {
        val (first, second, other) = listOf(letter("a", "/routine x"), letter("a", "after it"), letter("b", "elsewhere"))
        for (one in listOf(first, second, other)) outbox.add(one)
        score.says = { if ("/a/" in it.path) score.error(403, "only_in_score") else null }
        assertNull(outbox.goes(api))
        assertEquals(listOf("No.", null), outbox.letters.value.map { it.refused })
        assertEquals(listOf("elsewhere"), made())
        assertNull(nextOf(outbox.letters.value.filter { it.chatId == "a" }))
        // Another start changes nothing of it; then it goes on when the person says so.
        starts()
        assertEquals("No.", outbox.letters.value.first().refused)
        score.says = { null }
        sending.again(first.key)
        outbox.goes(api)
        assertEquals(listOf("elsewhere", "/routine x", "after it"), made())
    }

    @Test
    fun `an error that stays with one message lets the other chats go on, and says so at it`() = runBlocking {
        val bad = letter("a", "bad")
        for (one in listOf(bad, letter("a", "behind"), letter("b", "one"), letter("c", "two"))) outbox.add(one)
        score.says = { if (it.json?.contains("\"bad\"") == true) score.error(500, "internal") else null }
        assertTrue(outbox.goes(api) is Told.Refused)
        assertEquals(listOf("one", "two"), made())
        assertEquals(listOf("bad", "behind"), waits())
        assertEquals(setOf(bad.key), sending.held.value.keys)
        // Score answered each try, and it isn't in the chat: it can go back into its box.
        assertEquals(Back.DONE, sending.takeBack(bad.key, api, ::back))
        assertTrue(sending.held.value.isEmpty())
        outbox.goes(api)
        assertEquals(listOf("one", "two", "behind"), made())
        assertEquals("bad", outbox.notes.single().text)
    }

    @Test
    fun `one that was made in spite of its error isn't taken back, and without Score nobody knows`() = runBlocking {
        val one = letter("a", "made")
        outbox.add(one)
        assertNull(outbox.goes(apiOf(object : Road by score {
            override suspend fun ask(ask: Ask): Attempt = score.ask(ask).let { score.error(500, "internal") }
        }))?.takeIf { it !is Told.Refused })
        assertEquals(listOf("made"), made())
        assertEquals(Back.UNKNOWN, sending.takeBack(one.key, apiOf(away(false)), ::back))
        assertEquals(Back.TOO_LATE, sending.takeBack(one.key, api, ::back))
        outbox.goes(api)
        assertEquals(listOf("made"), made())
        assertTrue(waits().isEmpty())
    }

    @Test
    fun `an older message with the same words doesn't make a held one look sent`() = runBlocking {
        val before = listOf(
            letter("a", LOOK_AT_THIS).copy(shared = "One page"), letter("a", LOOK_AT_THIS, encloses()).copy(shared = ""), letter("a", "ok"),
        )
        for (one in before) outbox.add(one)
        assertNull(outbox.goes(api))
        assertEquals(3, made().size)
        val same = listOf(
            letter("a", LOOK_AT_THIS).copy(shared = "Another page"), letter("a", LOOK_AT_THIS).copy(shared = "One page"),
            letter("a", LOOK_AT_THIS, encloses()).copy(shared = ""), letter("a", "ok"),
        )
        for (one in same) {
            outbox.add(one)
            score.says = { if (it.method == "POST" && it.path.endsWith("/messages")) score.error(500, "internal") else null }
            outbox.goes(api)
            assertEquals(setOf(one.key), sending.held.value.keys)
            assertEquals(Back.DONE, sending.takeBack(one.key, api, ::back))
            outbox.share.value?.let { outbox.dropShare(it.id) }
        }
        score.says = { null }
        outbox.goes(api)
        assertEquals(3, made().size)
    }

    @Test
    fun `the id of a message is made as Score makes it`() =
        assertEquals("64ecca8e-6c1d-80e1-b71b-dacd9dfa815c", messageIdOf("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77", "0a1b2c3d-0000-4000-8000-000000000001"))

    @Test
    fun `a damaged file and a file that is too slow hold up nobody, and say why`() = runBlocking {
        val damaged = encloses(200_000)
        File(temporary.root, "files/${damaged.id}").run { writeBytes(readBytes().also { it[150_000] = (it[150_000] + 1).toByte() }) }
        val slow = letter("s", "slow", encloses())
        for (one in listOf(letter("a", "damaged", damaged), letter("b", "words"), slow, letter("c", "file", encloses()))) outbox.add(one)
        var puts = 0
        score.says = {
            if (it.file != null) puts += 1
            // The second that goes up is the slow one; its time was over while it went.
            if (it.file != null && puts != 2) Attempt.Silence(Failure(Why.NO_ANSWER, "I")) else null
        }
        outbox.goes(api)
        assertEquals(listOf("file", "words"), made().sorted())
        assertTrue("can’t read “a.bin”" in outbox.letters.value.single { it.text == "damaged" }.refused!!)
        outbox.goes(api)
        assertTrue("too long" in outbox.letters.value.single { it.text == "slow" }.refused!!)
        // Nothing of the damaged one was sent.
        assertEquals(3, puts)
        score.says = { null }
        sending.again(slow.key)
        outbox.goes(api)
        assertEquals(listOf("damaged"), waits())
    }

    @Test
    fun `while a large file goes up, words go in every other chat`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val files = apiOf(object : Road by score {
            override suspend fun ask(ask: Ask): Attempt { gate.await(); return score.ask(ask) }
        })
        for (one in listOf(letter("a", "large", encloses()), letter("a", "behind it"), letter("b", "words"))) outbox.add(one)
        val bringing = launch { sending.bring(files) }
        yield()
        assertEquals(0L to 10L, sending.onItsWay.value.values.single().run { gone to all })
        assertNull(sending.send(api) { _, _ -> })
        assertEquals(listOf("words"), made())
        gate.complete(Unit)
        bringing.join()
        outbox.goes(api)
        assertEquals(listOf("words", "large", "behind it"), made())
        assertTrue(sending.onItsWay.value.isEmpty())
    }

    private fun away(isLeaving: Boolean) = object : Road {
        override suspend fun ask(ask: Ask): Attempt {
            ask.mayHaveArrived = isLeaving
            return Attempt.Silence(Failure(Why.NO_NETWORK))
        }
        override fun close() = Unit
    }

    @Test
    fun `without network it can be taken back at any time, but not once it may have arrived`() = runBlocking {
        val (one, two) = letter("a", "one") to letter("a", "two")
        for (each in listOf(one, two)) outbox.add(each)
        assertTrue(outbox.goes(apiOf(away(false))) is Told.NotReached)
        starts()
        assertEquals(Back.DONE, sending.takeBack(one.key, null, ::back))
        assertTrue(outbox.goes(apiOf(away(true))) is Told.NotReached)
        starts()
        assertEquals(Back.TOO_LATE, sending.takeBack(two.key, api, ::back))
        // A later try without network says nothing about the one before it.
        outbox.goes(apiOf(away(false)))
        assertEquals(Back.TOO_LATE, sending.takeBack(two.key, api, ::back))
        outbox.goes(api)
        assertEquals(listOf("two"), made())
    }

    @Test
    fun `files that Score has forgotten go up once more, and after months nothing goes by itself`() = runBlocking {
        outbox.add(letter("a", "with a file", encloses().copy(upload = "5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77")))
        outbox.goes(api)
        assertEquals(10, score.files.getValue(score.made.single().files.single()).size)
        assertTrue(File(temporary.root, "files").list()!!.isEmpty())

        outbox.add(letter("a", "old"))
        now += 151L * 24 * 3_600_000
        val before = score.sent
        outbox.goes(api)
        assertEquals(before, score.sent)
        assertTrue("months" in outbox.letters.value.single().refused!!)
    }
}
