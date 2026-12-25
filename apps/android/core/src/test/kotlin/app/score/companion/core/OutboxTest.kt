package app.score.companion.core

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Road
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Outbox
import app.score.companion.core.talk.nextOf
import java.io.File
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class OutboxTest {
    @get:Rule
    val temporary = TemporaryFolder()

    /** The phone's battery is out. */
    private class Died : Error()

    /** What Score does by docs/APP-API.md: a key makes one message, and a key with another body is refused. */
    private class Score(private val random: Random?) : Road {
        val made = mutableListOf<Triple<String, String, List<String>>>()
        val files = mutableMapOf<String, ByteArray>()
        private val keys = mutableMapOf<String, Pair<String, String>>()
        /** What goes wrong next; null: chance decides, or nothing does. */
        var next: Attempt? = null
        var sent = 0

        private fun breaks(ask: Ask, isBefore: Boolean): Attempt? {
            next?.let { return it.takeIf { isBefore } }
            return when (random?.nextInt(9)) {
                0 -> Attempt.Silence(Failure(Why.NO_ANSWER))
                1 -> Attempt.ShutOut
                2 -> throw Died()
                3 -> if (isBefore) error(500, "internal") else null
                else -> null
            }
        }

        override suspend fun ask(ask: Ask): Attempt {
            if (random?.nextInt(4) == 0) return Attempt.Silence(Failure(Why.NO_NETWORK))
            // From here on nobody but Score can say whether it came.
            ask.mayHaveArrived = true
            breaks(ask, true)?.let { return it }
            val answer = if (ask.path.endsWith("/files")) {
                val id = UUID.randomUUID().toString()
                files[id] = Buffer().also { ask.file!!.writeTo(it) }.readByteArray()
                """{"id":"$id"}"""
            } else {
                sent += 1
                val body = Json.parseToJsonElement(ask.json!!).jsonObject
                val key = body["key"]!!.jsonPrimitive.content
                val before = keys[key]
                if (before != null && before.first != ask.json) return error(409, "key_used")
                val brought = body["files"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty()
                if (before == null && brought.any { it !in files }) return error(400, "bad_request")
                if (before == null) {
                    keys[key] = ask.json to "m${made.size}"
                    made += Triple(ask.path.split('/')[4], body["text"]!!.jsonPrimitive.content, brought)
                }
                """{"id":"${keys.getValue(key).second}","again":${before != null}}"""
            }
            return breaks(ask, false) ?: Attempt.Answer(200, true, answer)
        }

        fun error(status: Int, code: String) = Attempt.Answer(status, true, """{"error":{"code":"$code","message":"No."}}""")
        override fun close() = Unit
    }

    private fun api(score: Score) = ScoreApi(Door(listOf(Address("10.0.0.1", 1)), null, { score }, againMs = 0))
    private var now = 1_000_000_000_000L

    private inner class Phone(private val sealer: Sealer) {
        val folder: File = temporary.newFolder()
        val vault = Vault(File(folder, "files"))
        lateinit var outbox: Outbox

        /** As after a start of the app: nothing is left but what is on the disk. */
        fun starts() = runBlocking { outbox = Outbox(SealedFile(File(folder, "outbox"), sealer, 1_000_000), vault, { now }, Dispatchers.Unconfined).also { it.open() } }
        fun encloses(bytes: ByteArray): Enclosed {
            val id = UUID.randomUUID().toString()
            val stored = vault.put(id, bytes.inputStream(), 1_000_000)
            return Enclosed(id, "a.bin", null, stored.size, false, stored.key)
        }
        fun isEmpty() = folder.walk().none { it.isFile && it.parentFile.name == "files" }
    }

    private fun letter(chat: String, text: String, files: List<Enclosed> = emptyList()) = Letter(UUID.randomUUID().toString(), chat, text, now, files = files)

    @Test
    fun `wherever it breaks, each message arrives once and in its chat's order, and one taken back never`() = forAll(400) { random ->
        val sealer = SoftSealer(random)
        /** The phone may also die in the moment before or after it writes. */
        val dying = object : Sealer by sealer {
            var chance = 0
            override fun seal(plain: ByteArray): ByteArray = if (chance > 0 && random.nextInt(chance) == 0) throw Died() else sealer.seal(plain)
        }
        val phone = Phone(dying).apply { starts() }
        val score = Score(random)
        val written = mutableMapOf<String, MutableList<String>>("a" to mutableListOf(), "b" to mutableListOf())
        val bytes = mutableMapOf<String, ByteArray>()
        val takenBack = mutableSetOf<String>()
        val heard = mutableListOf<String>()
        var n = 0
        var rounds = 0
        while (n < 6 || phone.outbox.letters.value.isNotEmpty()) {
            assertTrue("It never ends", rounds++ < 2_000)
            if (n < 6 && random.nextBoolean()) runBlocking {
                val chat = random.one(listOf("a", "b"))
                val content = random.nextBytes(random.nextInt(100_000))
                val one = letter(chat, "t${n++}", if (random.nextInt(3) == 0) listOf(phone.encloses(content)) else emptyList())
                if (one.files.isNotEmpty()) bytes[one.text] = content
                dying.chance = 0
                phone.outbox.add(one)
                written.getValue(chat) += one.text
            }
            if (random.nextInt(6) == 0) phone.outbox.letters.value.randomOrNull(random)?.let { one ->
                val was = runBlocking { phone.outbox.takeBack(one.key) }
                assertEquals(one.mayHaveArrived, was == null)
                if (was != null) takenBack += one.text
            }
            dying.chance = 12
            try {
                runBlocking { phone.outbox.send(api(score)) { one, id -> heard += "${one.text} $id" } }
            } catch (_: Died) {
                phone.starts()
            }
            dying.chance = 0
        }
        for ((chat, texts) in written) assertEquals(texts - takenBack, score.made.filter { it.first == chat }.map { it.second })
        for ((_, text, files) in score.made) assertEquals(bytes[text]?.toList(), files.singleOrNull()?.let { score.files.getValue(it).toList() })
        // The one who writes heard the right name for each.
        for (one in heard) assertEquals(one.substringBefore(' '), score.made[one.substringAfter(" m").toInt()].second)
        phone.starts()
        assertTrue(phone.isEmpty())
        phone.folder.deleteRecursively()
    }

    private fun quiet(block: suspend (Phone, Score, ScoreApi) -> Unit) = runBlocking {
        val score = Score(null)
        block(Phone(SoftSealer(Random(1))).apply { starts() }, score, api(score))
    }

    @Test
    fun `what Score refuses waits with its sentence and holds up only its own chat`() = quiet { phone, score, api ->
        score.next = score.error(403, "only_in_score")
        val (first, second, other) = listOf(letter("a", "/routine x"), letter("a", "after it"), letter("b", "elsewhere"))
        phone.outbox.add(first)
        phone.outbox.add(second)
        assertNull(phone.outbox.send(api) { _, _ -> })
        assertEquals(listOf("No.", null), phone.outbox.letters.value.map { it.refused })
        score.next = null
        phone.outbox.add(other)
        phone.outbox.send(api) { _, _ -> }
        assertEquals(listOf("elsewhere"), score.made.map { it.second })
        assertNull(nextOf(phone.outbox.letters.value))
        // Another start changes nothing of it; then it goes on when the person says so.
        phone.starts()
        assertEquals("No.", phone.outbox.letters.value.first().refused)
        phone.outbox.again(first.key)
        phone.outbox.send(api) { _, _ -> }
        assertEquals(listOf("elsewhere", "/routine x", "after it"), score.made.map { it.second })
    }

    @Test
    fun `without network it can be taken back at any time, but not once it may have arrived`() = quiet { phone, score, _ ->
        var isLeaving = false
        val away = object : Road {
            override suspend fun ask(ask: Ask): Attempt {
                ask.mayHaveArrived = isLeaving
                return Attempt.Silence(Failure(Why.NO_NETWORK))
            }
            override fun close() = Unit
        }
        val nobody = ScoreApi(Door(listOf(Address("10.0.0.1", 1)), null, { away }, againMs = 0))
        val (one, two) = letter("a", "one") to letter("a", "two")
        for (each in listOf(one, two)) phone.outbox.add(each)
        assertTrue(phone.outbox.send(nobody) { _, _ -> } is Told.NotReached)
        phone.starts()
        assertEquals("one", phone.outbox.takeBack(one.key)?.text)
        isLeaving = true
        assertTrue(phone.outbox.send(nobody) { _, _ -> } is Told.NotReached)
        phone.starts()
        assertNull(phone.outbox.takeBack(two.key))
        // A later try without network says nothing about the one before it.
        isLeaving = false
        phone.outbox.send(nobody) { _, _ -> }
        assertNull(phone.outbox.takeBack(two.key))
        phone.outbox.send(api(score)) { _, _ -> }
        assertEquals(listOf("two"), score.made.map { it.second })
    }

    @Test
    fun `files that Score has forgotten go up once more, a file the phone lost is named, and after months nothing goes by itself`() = quiet { phone, score, api ->
        val one = letter("a", "with a file", listOf(phone.encloses(ByteArray(10) { 1 }).copy(upload = "5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77")))
        phone.outbox.add(one)
        phone.outbox.send(api) { _, _ -> }
        assertEquals(10, score.files.getValue(score.made.single().third.single()).size)
        assertTrue(phone.isEmpty())

        val lost = phone.encloses(ByteArray(10))
        phone.outbox.add(letter("a", "lost", listOf(lost)))
        phone.vault.delete(lost.id)
        phone.outbox.send(api) { _, _ -> }
        assertTrue("can’t read a file" in phone.outbox.letters.value.single().refused!!)
        assertNotNull(phone.outbox.takeBack(phone.outbox.letters.value.single().key))

        phone.outbox.add(letter("a", "old"))
        now += 151L * 24 * 3_600_000
        val before = score.sent
        phone.outbox.send(api) { _, _ -> }
        assertEquals(before, score.sent)
        assertTrue("months" in phone.outbox.letters.value.single().refused!!)
    }

    @Test
    fun `in the phone it lies sealed, a full phone sends nothing, and after Unlink nothing is left`() = quiet { phone, score, api ->
        phone.outbox.add(letter("a", "a secret word", listOf(phone.encloses("another secret".encodeToByteArray()))))
        val lies = phone.folder.walk().filter(File::isFile).toList()
        assertEquals(2, lies.size)
        for (file in lies) assertFalse(Regex("secret|a\\.bin|mayHaveArrived").containsMatchIn(file.readBytes().toString(Charsets.ISO_8859_1)))
        // Nothing can be written any more, not even that it is on its way: then it doesn't go.
        val name = File(phone.folder, "outbox.new").apply { mkdir() }
        assertEquals("cant_store", (phone.outbox.send(api) { _, _ -> } as Told.Refused).code)
        assertTrue(score.made.isEmpty())
        name.delete()
        phone.outbox.forget()
        assertTrue(phone.folder.walk().none(File::isFile))
        assertTrue(phone.outbox.letters.value.isEmpty())
    }
}
