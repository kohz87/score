package app.score.companion.core

import app.score.companion.core.api.Newest
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Road
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Back
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.LONGEST_SHARED
import app.score.companion.core.talk.LOOK_AT_THIS
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Outbox
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.talk.fitsBeside
import app.score.companion.core.talk.sharedWords
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskForm
import app.score.companion.core.task.When
import app.score.companion.core.task.toForm
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.time.ZoneId
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** What another app hands over: kept until the person says where it goes, and then sent once, or not at all. */
class ShareTest {
    @get:Rule
    val temporary = TemporaryFolder()
    private var now = 1_000_000_000_000L

    private class Failing(private val random: Random, private val real: Sealer) : Sealer {
        var chance = 0
        private fun fails() {
            if (chance == 0 || random.nextInt(chance) != 0) return
            throw when (random.nextInt(3)) { 0 -> Died(); 1 -> IOException("disk"); else -> GeneralSecurityException("Keystore") }
        }
        override fun seal(plain: ByteArray): ByteArray { fails(); return real.seal(plain) }
        override fun open(sealed: ByteArray): ByteArray { fails(); return real.open(sealed) }
    }

    private inner class Phone(private val sealer: Sealer) {
        val folder: File = temporary.newFolder()
        val vault = Vault(File(folder, "files"))
        var outbox = made()
        private fun made() = Outbox(SealedFile(File(folder, "outbox"), sealer, 1_000_000), vault, { now }, Dispatchers.Unconfined)
        fun starts() {
            outbox = made()
            runBlocking { outbox.open() }
        }
        fun encloses(bytes: ByteArray): Enclosed {
            val id = UUID.randomUUID().toString()
            val stored = vault.put(id, bytes.inputStream(), 1_000_000)
            return Enclosed(id, "a.bin", null, stored.size, false, stored.key)
        }
        val files get() = File(folder, "files").list().orEmpty().toSet()
    }

    private fun api(road: Road) = ScoreApi(Door(listOf(Address("10.0.0.1", 1)), null, { road }, againMs = 0))
    private fun share(text: String, files: List<Enclosed> = emptyList()) = Share(UUID.randomUUID().toString(), now, text, files)

    @Test
    fun `whatever is shared in whatever order, and wherever it breaks, only what the person sent goes, once, with the files that stood there`() = forAll(600) { random ->
        val disk = Failing(random, SoftSealer(random))
        val phone = Phone(disk).apply { starts() }
        val score = MadeUpScore(random) { now }
        val bytes = mutableMapOf<String, List<Byte>>()
        /** Pressed with Send while this stood on the screen, and those where the phone said that it isn't sent. */
        val pressed = mutableSetOf<String>()
        val not = mutableSetOf<String>()
        fun <T> tries(what: suspend () -> T): T? = try {
            runBlocking { what() }
        } catch (_: Died) {
            try { phone.starts() } catch (_: Died) { }
            null
        } catch (_: IOException) {
            null
        } catch (_: GeneralSecurityException) {
            null
        }
        var onScreen: Share? = null
        repeat(40) { n ->
            now += 1_000
            disk.chance = if (n < 30) 5 else 0
            if (!phone.outbox.isOpen) tries { phone.outbox.open() }
            when (random.nextInt(8)) {
                0, 1 -> if (phone.outbox.isOpen) {
                    val content = random.nextBytes(1 + random.nextInt(70_000))
                    val new = share("s$n", if (random.nextBoolean()) listOf(phone.encloses(content)) else emptyList())
                    if (new.files.isNotEmpty()) bytes[new.text] = content.toList()
                    tries { phone.outbox.keepShare(new) }
                }
                2 -> onScreen = phone.outbox.share.value
                // The screen may be behind: another thing came a moment ago.
                3, 4 -> onScreen?.let { shown ->
                    val isSent = tries { phone.outbox.sendShare(shown.id) { it.letter("", ShareTo("a"), now) } }
                    if (isSent != false) pressed += shown.text
                    if (isSent == false && shown.text !in pressed) not += shown.text
                    if (isSent == true) onScreen = null
                }
                5 -> onScreen?.let { tries { phone.outbox.dropShare(it.id) } }
                6 -> phone.outbox.letters.value.randomOrNull(random)?.let { one -> tries { phone.outbox.sending.takeBack(one.key, api(score), ::back) } }
                else -> tries { phone.starts() }
            }
            tries { phone.outbox.goes(api(score)) }
        }
        disk.chance = 0
        score.random = null
        phone.starts()
        runBlocking { phone.outbox.goes(api(score)) }
        assertTrue(phone.outbox.letters.value.isEmpty())
        val there = score.made.map { checkNotNull(it.shared) }
        assertEquals(there.distinct(), there)
        assertTrue("$there of $pressed", pressed.containsAll(there))
        for (text in not - pressed) assertFalse(text in there)
        for (one in score.made) {
            assertEquals(LOOK_AT_THIS, one.text)
            assertEquals(bytes[one.shared], one.files.singleOrNull()?.let { score.files.getValue(it).toList() })
        }
        // No word of others ever became the person's own, and no file lies there that nobody named.
        assertTrue(phone.outbox.notes.isEmpty())
        assertEquals(phone.outbox.share.value?.files.orEmpty().map(Enclosed::id).toSet(), phone.files)
        phone.folder.deleteRecursively()
    }

    private fun quiet(block: suspend (Phone, MadeUpScore) -> Unit) = runBlocking { block(Phone(SoftSealer(Random(1))).apply { starts() }, MadeUpScore(null) { now }) }

    @Test
    fun `a new thing takes the place of the one before, and a press meant for that one sends nothing`() = quiet { phone, score ->
        val (first, second) = share("one", listOf(phone.encloses(ByteArray(5)))) to share("two", listOf(phone.encloses(ByteArray(6))))
        phone.outbox.keepShare(first)
        phone.outbox.keepShare(second)
        assertEquals(setOf(second.files.single().id), phone.files)
        assertFalse(phone.outbox.sendShare(first.id) { it.letter("", ShareTo("a"), now) })
        phone.outbox.writeShare(first.id, "for the first", null)
        phone.outbox.dropShare(first.id)
        phone.starts()
        assertEquals(second, phone.outbox.share.value)
        phone.outbox.goes(api(score))
        assertTrue(score.made.isEmpty())
        phone.outbox.dropShare(second.id)
        assertTrue(phone.files.isEmpty())
    }

    @Test
    fun `taken back it is a shared thing again, with the person's words, and never their own text`() = quiet { phone, score ->
        val file = phone.encloses(ByteArray(5))
        val first = share("Buy now", listOf(file))
        phone.outbox.keepShare(first)
        assertTrue(phone.outbox.sendShare(first.id) { it.letter(" What is it? ", ShareTo("a", "t", true), now) })
        assertEquals(listOf("What is it?", "Buy now"), phone.outbox.letters.value.single().let { listOf(it.text, it.shared) })
        // Another thing that came meanwhile isn't lost for it.
        phone.outbox.keepShare(share("two"))
        assertEquals(Back.TOO_LATE, phone.outbox.sending.takeBack(first.id, null, ::back))
        phone.outbox.dropShare(phone.outbox.share.value!!.id)
        assertEquals(Back.DONE, phone.outbox.sending.takeBack(first.id, null, ::back))
        phone.starts()
        val again = phone.outbox.share.value!!
        assertTrue(phone.outbox.notes.isEmpty() && phone.outbox.letters.value.isEmpty() && again.id != first.id)
        assertEquals(listOf("Buy now", "What is it?", ShareTo("a", "t", true), setOf(file.id)), listOf(again.text, again.words, again.to, phone.files))
        assertTrue(phone.outbox.sendShare(again.id) { it.letter("", ShareTo("b"), now) })
        phone.outbox.goes(api(score))
        assertEquals("b" to LOOK_AT_THIS, score.made.single().run { chat to text })
    }

    @Test
    fun `on the page “New task” it goes only without files and only when nothing stands there`() = quiet { phone, _ ->
        val with = share("one", listOf(phone.encloses(ByteArray(5))))
        val form = { it: Share -> TaskForm("Look", shared = it.text) }
        phone.outbox.keepShare(with)
        assertFalse(phone.outbox.shareToForm(with.id, form))
        val words = share("two")
        phone.outbox.keepShare(words)
        phone.outbox.keepForm { TaskForm("Mine") }
        assertFalse(phone.outbox.shareToForm(words.id, form))
        assertEquals("Mine" to "two", phone.outbox.form?.title to phone.outbox.share.value?.text)
        phone.outbox.keepForm { null }
        assertTrue(phone.outbox.shareToForm(words.id, form))
        phone.starts()
        assertEquals(TaskForm("Look", shared = "two") to null, phone.outbox.form to phone.outbox.share.value)
    }

    @Test
    fun `a task with words of another app never starts alone, whatever was chosen`() = forAll(200) { random ->
        val at = "2026-12-26T09:00:00Z"
        val begins = random.one(listOf(When(), When(When.MYSELF), When(When.WAIT, at, "UTC"), When(When.WAIT, after = listOf("t1"))))
        val task = NewTask("k", "Title", agentId = "lead", begins = begins, shared = random.text(40))
        val request = task.toRequest()
        assertEquals(listOf(When(When.MYSELF), null, task.shared), listOf(request.begins, request.notAfter, request.shared))
        assertNull(task.deadline)
        assertEquals(task.shared, task.toForm(ZoneId.of("UTC")).shared)
    }

    @Test
    fun `its words are one text without what nobody sees, and Score's limit is counted in bytes`() = forAll { random ->
        val said = sharedWords(random.text(20), List(random.nextInt(3)) { random.text(40) })
        if (said != null) {
            assertTrue(said, said.isNotBlank() && said.none { it == '\u202e' || (it.isISOControl() && it != '\n') })
            assertEquals(said.encodeToByteArray().size <= LONGEST_SHARED, fitsBeside(said))
        }
        assertEquals("A page\n\nhttps://a.example", sharedWords("A page", listOf("https://a.example")))
        assertEquals("A page https://a.example", sharedWords("A page", listOf("A page https://a.example")))
        assertNull(sharedWords(" ", listOf("\u200b", "")))
        assertFalse(fitsBeside("é".repeat(LONGEST_SHARED / 2 + 1)))
        assertTrue(fitsBeside("é".repeat(LONGEST_SHARED / 2)))
    }

    private fun hello(newest: String) = object : Road {
        override suspend fun ask(ask: Ask) =
            Attempt.Answer(200, true, """{"api":1,"update":"Too old.","phone":{"id":"5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77","name":"x","approves":true}$newest}""")
        override fun close() = Unit
    }

    @Test
    fun `an app that is too old still hears of the newer one, and an odd word about it is none`() = runBlocking {
        val good = """{"build":2,"version":"0.2.0","size":3,"sha256":"${"a".repeat(64)}"}"""
        val api = api(hello(""","newest":$good"""))
        assertTrue(api.hello() is Told.TooOld)
        assertEquals(2, (api.newest() as Told.Good).value?.build)
        val odd = listOf("", ""","newest":null""", ""","newest":7""", ""","newest":[]""") +
            listOf("\"build\":0", "\"version\":\"../x\"", "\"size\":99999999", "\"sha256\":\"ABC\"").map { ""","newest":${good.dropLast(1)},$it}""" }
        for (one in odd) assertNull(one, (api(hello(one)).newest() as Told.Good).value)
    }

    @Test
    fun `only the very file that Score spoke of is it, and only a higher number is newer`() = forAll { random ->
        val file = random.nextBytes(1 + random.nextInt(50))
        val said = Newest(2, "0.2.0", file.size.toLong(), java.security.MessageDigest.getInstance("SHA-256").digest(file).joinToString("") { "%02x".format(it) })
        assertTrue(said.isThis(file) && said.isNewer)
        val other = file.copyOf().also { it[random.nextInt(it.size)] = (it[0] + 1 + random.nextInt(200)).toByte() }
        assertEquals(other.contentEquals(file), said.isThis(other))
        assertFalse(said.isThis(file + 0) || said.copy(size = said.size + 1).isThis(file) || said.copy(build = AppBuild.number).isNewer)
    }

    @Test
    fun `a letter of an app before this one is the person's own`() {
        assertNull(Letter("k", "a", "hi", 1).shared)
    }
}
