package app.score.companion.core

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Address
import app.score.companion.core.net.Door
import app.score.companion.core.talk.Back
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Note
import app.score.companion.core.talk.Outbox
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** What the phone keeps, whatever fails. How it goes to Score, chat by chat: SendingTest. */
class OutboxTest {
    @get:Rule
    val temporary = TemporaryFolder()
    private var now = 1_000_000_000_000L

    /** The Keystore and the disk: each reading and writing may fail, or the phone may die there. `chance`: one in so many; 0 never. */
    private class Failing(private val random: Random, private val real: Sealer) : Sealer {
        var chance = 0
        private fun fails() {
            if (chance == 0 || random.nextInt(chance) != 0) return
            throw when (random.nextInt(4)) { 0 -> Died(); 1 -> IOException("disk"); else -> GeneralSecurityException("Keystore") }
        }
        override fun seal(plain: ByteArray): ByteArray { fails(); return real.seal(plain) }
        override fun open(sealed: ByteArray): ByteArray { fails(); return real.open(sealed) }
    }

    private inner class Phone(private val sealer: Sealer) {
        val folder: File = temporary.newFolder()
        val vault = Vault(File(folder, "files"))
        lateinit var outbox: Outbox

        /** As after a start of the app: nothing is left but what is on the disk. */
        fun starts() = runBlocking {
            outbox = Outbox(SealedFile(File(folder, "outbox"), sealer, 1_000_000), vault, { now }, Dispatchers.Unconfined)
            outbox.open()
        }
        fun encloses(bytes: ByteArray): Enclosed {
            val id = UUID.randomUUID().toString()
            val stored = vault.put(id, bytes.inputStream(), 1_000_000)
            return Enclosed(id, "a.bin", null, stored.size, false, stored.key)
        }
        val files get() = File(folder, "files").list().orEmpty().toSet()
    }

    private fun api(score: MadeUpScore) = ScoreApi(Door(listOf(Address("10.0.0.1", 1)), null, { score }, againMs = 0))
    private fun letter(chat: String, text: String, files: List<Enclosed> = emptyList()) = Letter(UUID.randomUUID().toString(), chat, text, now, files = files)

    @Test
    fun `whatever can't be read or written, and wherever the app ends, no message is lost, none is sent twice, and one taken back never`() = forAll(1_000) { random ->
        val disk = Failing(random, SoftSealer(random))
        val phone = Phone(disk).apply { starts() }
        val score = MadeUpScore(random) { now }
        val written = mapOf("a" to mutableListOf<String>(), "b" to mutableListOf(), "c" to mutableListOf())
        val bytes = mutableMapOf<String, ByteArray>()
        val takenBack = mutableSetOf<String>()
        val heard = mutableListOf<String>()
        var n = 0
        var rounds = 0
        /** Died: the app starts anew. Otherwise null when the phone said that it couldn't. */
        fun <T> tries(what: suspend () -> T): T? = try {
            runBlocking { what() }
        } catch (_: Died) {
            try { phone.starts() } catch (_: Died) { phone.outbox = Outbox(SealedFile(File(phone.folder, "outbox"), disk, 1_000_000), phone.vault, { now }, Dispatchers.Unconfined) }
            null
        } catch (_: IOException) {
            null
        } catch (_: GeneralSecurityException) {
            null
        }
        /** What is really on the phone, wherever it lies there. */
        fun kept(): List<String> {
            val was = disk.chance
            disk.chance = 0
            val other = runBlocking { Outbox(SealedFile(File(phone.folder, "outbox"), disk, 1_000_000), Vault(File(phone.folder, "none")), { now }, Dispatchers.Unconfined).also { it.open() } }
            disk.chance = was
            return other.letters.value.map(Letter::text) + other.notes.map(Note::text)
        }
        while (n < 8 || phone.outbox.letters.value.isNotEmpty() || phone.outbox.cantRead.value) {
            assertTrue("It never ends", rounds++ < 3_000)
            now += 1_000
            disk.chance = if (rounds < 60) 4 else 12
            if (random.nextInt(3) == 0) tries { phone.starts() }
            tries { phone.outbox.open() }
            val canRead = phone.outbox.isOpen
            if (n < 8 && random.nextBoolean()) {
                val chat = random.one(listOf("a", "b", "c"))
                val text = "t${n++}"
                val content = random.nextBytes(random.nextInt(100_000))
                val files = if (canRead && random.nextInt(3) == 0) listOf(phone.encloses(content)) else emptyList()
                val isStored = tries { phone.outbox.add(letter(chat, text, files)) } != null
                if (!canRead) assertFalse(isStored)
                // Died after writing, it is there all the same; where the phone said that it couldn't, it isn't.
                val isThere = text in kept()
                if (isStored) assertTrue(isThere)
                if (isThere) {
                    written.getValue(chat) += text
                    if (files.isNotEmpty()) bytes[text] = content
                }
            }
            if (random.nextInt(5) == 0) phone.outbox.letters.value.randomOrNull(random)?.let { one ->
                val was = tries { phone.outbox.sending.takeBack(one.key, api(score)) { back(it).copy(chatId = "box ${it.text}") } }
                if (was == Back.DONE) takenBack += one.text
                // It died on the way, perhaps after writing.
                if (was == null && phone.outbox.letters.value.none { it.key == one.key } && "box ${one.text}" in phone.outbox.notes.map(Note::chatId)) takenBack += one.text
            }
            if (random.nextInt(5) == 0) phone.outbox.letters.value.filter { it.refused != null }.forEach { tries { phone.outbox.sending.again(it.key) } }
            tries { phone.outbox.goes(api(score)) { one, id -> heard += "${one.text} $id" } }
            val there = score.made.map { it.text }
            for (text in written.values.flatten() - takenBack) assertTrue("$text is lost", text in there || text in kept())
        }
        // What Score has and the phone couldn't write down comes once more after a start, and is known by its key.
        disk.chance = 0
        score.random = null
        phone.starts()
        runBlocking { phone.outbox.goes(api(score)) }
        assertTrue(phone.outbox.letters.value.isEmpty())
        for ((chat, texts) in written) assertEquals(texts - takenBack, score.made.filter { it.chat == chat }.map { it.text })
        assertEquals(takenBack, phone.outbox.notes.map(Note::text).toSet())
        for (one in score.made) assertEquals(bytes[one.text]?.toList(), one.files.singleOrNull()?.let { score.files.getValue(it).toList() })
        // The one who writes heard the right name for each.
        for (one in heard) assertEquals(one.substringBefore(' '), score.made.single { it.id == one.substringAfter(' ') }.text)
        assertEquals(phone.outbox.notes.flatMap(Note::files).map(Enclosed::id).toSet(), phone.files)
        phone.folder.deleteRecursively()
    }

    private fun quiet(block: suspend (Phone, MadeUpScore, ScoreApi, Failing) -> Unit) = runBlocking {
        val score = MadeUpScore(null) { now }
        val disk = Failing(Random(1), SoftSealer(Random(1)))
        block(Phone(disk).apply { starts() }, score, api(score), disk)
    }

    @Test
    fun `what can't be read now is neither deleted nor written over, and is there when it can be read again`() = quiet { phone, score, api, disk ->
        phone.outbox.add(letter("a", "with a file", listOf(phone.encloses(ByteArray(10)))))
        phone.outbox.keep { listOf(Note("b", text = "half a")) to mapOf("q" to "an ans") }
        val lies = File(phone.folder, "outbox").readBytes().toList()
        disk.chance = 1
        for (seed in 1..20) try { phone.starts() } catch (_: Died) { }
        assertFalse(try { phone.outbox.open() } catch (_: Died) { false })
        disk.chance = 0
        // It wasn't opened yet, so nothing goes in and nothing goes out.
        assertThrows(CantRead::class.java) { runBlocking { phone.outbox.add(letter("a", "another")) } }
        assertThrows(CantRead::class.java) { runBlocking { phone.outbox.keep { emptyList<Note>() to emptyMap() } } }
        assertNull(phone.outbox.goes(api))
        assertTrue(score.made.isEmpty())
        assertEquals(lies, File(phone.folder, "outbox").readBytes().toList())
        assertEquals(1, phone.files.size)
        assertTrue(phone.outbox.open())
        assertFalse(phone.outbox.cantRead.value)
        assertEquals("half a", phone.outbox.notes.single().text)
        assertEquals(mapOf("q" to "an ans"), phone.outbox.answers)
        phone.outbox.goes(api)
        assertEquals(10, score.files.getValue(score.made.single().files.single()).size)
    }

    @Test
    fun `what isn't a whole list, or is from a newer app, is no empty one`() = quiet { phone, _, _, _ ->
        for (bytes in listOf("no list", """{"v":2,"letters":[]}""", """{"letters":[{"key":"k"}]}""")) {
            val file = SealedFile(File(phone.folder, "outbox"), SoftSealer(Random(1)), 1_000)
            runBlocking { phone.outbox.forget() }
            file.write(bytes.encodeToByteArray())
            phone.starts()
            assertTrue(phone.outbox.cantRead.value)
            assertTrue(File(phone.folder, "outbox").exists())
        }
    }

    @Test
    fun `a message leaves its box in the same write, and comes back into it in one`() = quiet { phone, _, _, _ ->
        val file = phone.encloses(ByteArray(5))
        phone.outbox.keep { listOf(Note("a", text = "hel", files = listOf(file)), Note("b", text = "stays"), Note("c")) to emptyMap() }
        assertEquals(listOf("a", "b"), phone.outbox.notes.map(Note::chatId))
        val one = letter("a", "hello", listOf(file))
        phone.outbox.add(one)
        phone.starts()
        assertEquals(listOf("stays"), phone.outbox.notes.map(Note::text))
        assertEquals("hello", phone.outbox.letters.value.single().text)
        assertEquals("hello", phone.outbox.takeBack(one.key, into = ::back)?.text)
        phone.starts()
        assertTrue(phone.outbox.letters.value.isEmpty())
        assertEquals(setOf("stays", "hello"), phone.outbox.notes.map(Note::text).toSet())
        assertEquals(setOf(file.id), phone.files)
    }

    @Test
    fun `in the phone it lies sealed, a full phone sends nothing, and after Unlink nothing is left`() = quiet { phone, score, api, _ ->
        phone.outbox.add(letter("a", "a secret word", listOf(phone.encloses("another secret".encodeToByteArray()))))
        phone.outbox.keep { listOf(Note("b", text = "a secret half")) to mapOf("q" to "a secret answer") }
        val lies = phone.folder.walk().filter(File::isFile).toList()
        assertEquals(2, lies.size)
        for (file in lies) assertFalse(Regex("secret|a\\.bin|mayHaveArrived").containsMatchIn(file.readBytes().toString(Charsets.ISO_8859_1)))
        // Nothing can be written any more, not even that it is on its way: then it doesn't go.
        val name = File(phone.folder, "outbox.new").apply { mkdir() }
        assertTrue(phone.outbox.goes(api) != null)
        assertTrue(score.made.isEmpty())
        name.delete()
        phone.outbox.forget()
        assertTrue(phone.folder.walk().none(File::isFile))
        assertTrue(phone.outbox.letters.value.isEmpty())
    }

    @Test
    fun `full after Score's yes, the message counts as sent, and after another start it isn't made again`() = quiet { phone, score, api, _ ->
        phone.outbox.add(letter("a", "one"))
        val name = File(phone.folder, "outbox.new")
        assertNull(phone.outbox.sending.send(api) { _, _ -> name.mkdir() })
        assertTrue(phone.outbox.letters.value.isEmpty())
        name.delete()
        phone.starts()
        assertEquals(1, phone.outbox.letters.value.size)
        phone.outbox.goes(api)
        assertEquals(listOf("one"), score.made.map { it.text })
        assertTrue(phone.outbox.letters.value.isEmpty())
    }
}
