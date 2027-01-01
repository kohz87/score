package app.score.companion

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import app.score.companion.core.Base64Url
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.keep.AppLock
import app.score.companion.core.net.Address
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Outbox
import app.score.companion.core.talk.fitsBeside
import app.score.companion.model.Content
import app.score.companion.model.Handed
import app.score.companion.model.NOT_LINKED
import app.score.companion.model.Phone
import app.score.companion.model.Picked
import app.score.companion.model.take
import app.score.companion.share.ShareIn
import app.score.companion.share.given
import app.score.companion.share.isOfOthers
import app.score.companion.share.takenAs
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Instant
import java.util.concurrent.CountDownLatch
import kotlin.random.Random
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowToast

/** What any app may hand over with "Share to Score", and what of it comes in. */
@RunWith(RobolectricTestRunner::class)
class GivenTest {
    private val app = RuntimeEnvironment.getApplication()

    private inner class Kept(var isLinked: Boolean = true) : Phone {
        val folder = newFolder()
        override val name = ""
        override val timezone = "UTC"
        override val hasScreenLock = true
        override val lock = AppLock { 0 }
        override fun now(): Instant = Instant.EPOCH
        override val vault = Vault(File(folder, "files"))
        override val outbox = Outbox(SealedFile(File(folder, "outbox"), NoSealer, 9_000_000), vault, { 0 }, Dispatchers.Unconfined)
        override val drafts = Drafts(SealedFile(File(folder, "notes"), NoSealer, 9_000_000), Vault(File(folder, "note-files")), Dispatchers.Unconfined)
        override fun link() = if (isLinked) LinkRecord(Base64Url.of(ByteArray(32)), listOf(Address("10.0.0.1", 1)), null) else null
        override fun keep(record: LinkRecord) = Unit
        override fun identity(): PhoneIdentity? = null
        override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = error("Not here")
        override suspend fun approve(title: String, bytes: ByteArray, why: String): Signed = error("Not here")
        override fun forget() = Unit
        fun takes(intent: Intent) = runBlocking { app.given(intent)?.let { take(it) } }
        val files get() = File(folder, "files").list().orEmpty().toSet()
        val share get() = outbox.share.value
    }

    private fun there(uri: String, bytes: ByteArray): Uri = Uri.parse(uri).also { shadowOf(app.contentResolver).registerInputStreamSupplier(it) { bytes.inputStream() } }
    private val picture = ByteArrayOutputStream().also { Bitmap.createBitmap(9, 9, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 90, it) }.toByteArray()

    @Test
    fun `any app with anything in any order brings in only what Score takes, whole, at most ten, and leaves nothing else behind`() {
        val kinds = mapOf(
            "pdf" to "%PDF-1.7 x".toByteArray(), "txt" to "plain words".toByteArray(), "png" to picture, "zip" to byteArrayOf(80, 75, 3, 4, 9, 9), "exe" to byteArrayOf(77, 90, 0, 0, 1),
            "empty" to ByteArray(0),
        )
        repeat(250) { round ->
            val random = Random(20261226L + round)
            fun <T> one(vararg of: T) = of[random.nextInt(of.size)]
            val given = mutableListOf<ByteArray>()
            fun uri(n: Int): Any? {
                val (kind, bytes) = kinds.entries.random(random).toPair()
                val content = if (kind == "txt") "words $round $n".toByteArray() else if (kind == "pdf") "%PDF-$round $n".toByteArray() else bytes
                val end = one(kind, "TXT", "docx", "", "../../$kind", "a\u202Etxt")
                val address = one("content://others/$round/$n.$end", "content://others/$round/$n.$end", "content://${app.packageName}.files/$n", "content://0@${app.packageName}/x$n", "file:///data/data/${app.packageName}/$n", "https://a.example/$n")
                if (address.startsWith("content://others")) given += content
                return one<Any?>(there(address, content), there(address, content), there(address, content), 7, null, "content://others/words")
            }
            val texts = one<Any?>(null, "Words of others", "", "\u202E\u0000", 7, arrayListOf<Any?>("a", null, 3), "long ".repeat(9_000))
            val all = List(random.nextInt(14), ::uri)
            val intent = Intent(one(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE, Intent.ACTION_VIEW)).setType(one("text/plain", "*/*", "application/pdf", null)).apply {
                when (texts) { is String -> putExtra(Intent.EXTRA_TEXT, texts); is Int -> putExtra(Intent.EXTRA_TEXT, texts); is ArrayList<*> -> putExtra(Intent.EXTRA_TEXT, texts) }
                putExtra(Intent.EXTRA_STREAM, ArrayList(all))
                one<String?>(null, "A title", "x".repeat(500))?.let { putExtra(Intent.EXTRA_SUBJECT, it) }
            }
            val phone = Kept(isLinked = random.nextInt(8) != 0)
            val why = phone.takes(intent)
            val share = phone.share
            assertEquals("Round $round: $why", share == null, why != null || intent.action == Intent.ACTION_VIEW)
            assertEquals("Round $round", share?.files.orEmpty().map { it.id }.toSet(), phone.files)
            if (share == null) return@repeat
            assertTrue(phone.isLinked && share.files.size <= 10 && fitsBeside(share.text) && '\u202E' !in share.text)
            for (file in share.files) {
                val bytes = Buffer().also { phone.vault.copy(file.id, checkNotNull(file.key), it) }.readByteArray()
                assertTrue("Round $round: ${file.name}", file.name.none { it in "/\\\u202E\u0000" } && file.name.isNotBlank() && file.name.length <= 124)
                assertTrue("Round $round: ${file.name}", file.isPicture || file.name.startsWith("Shared text") || given.any { it.contentEquals(bytes) })
                assertFalse(bytes.contentEquals(kinds["zip"]!!) && !file.name.endsWith(".docx") || bytes.contentEquals(kinds["exe"]!!))
            }
        }
    }

    @Test
    fun `an address of this app is none of another's, however it is written`() {
        val own = app.packageName
        for (one in listOf("content://$own.androidx-startup/x", "content://$own/x", "content://10@$own.files/x", "content://a@b@$own/x", "CONTENT://$own/x", "content:///x", "file:///sdcard/x", "/x", "https://a/x", "content://${own.uppercase()}/x"))
            assertFalse(one, app.isOfOthers(Uri.parse(one)))
        assertTrue(app.isOfOthers(Uri.parse("content://media/external/1")) && app.isOfOthers(Uri.parse("content://0@media/external/1")))
    }

    @Test
    fun `what it is, its bytes say and not only its name`() {
        fun named(name: String, start: String, type: String = "") = takenAs(name, start.toByteArray(Charsets.ISO_8859_1), type)
        assertEquals("a.pdf", named("a.pdf", "%PDF-1"))
        assertEquals("a.txt.pdf", named("a.txt", "%PDF-1"))
        assertEquals("a.docx", named("a.docx", "PK\u0003\u0004"))
        assertNull(named("a.zip", "PK\u0003\u0004", "text/plain"))
        assertNull(named("a.apk", "PK\u0003\u0004"))
        assertNull(named("a.txt", "MZ\u0000\u0001"))
        assertEquals("a.csv", named("a.csv", "1;2"))
        assertEquals("note.sh.txt", named("note.sh", "#!/bin/sh", "text/x-sh"))
        assertNull(named("note.sh", "#!/bin/sh", "application/x-sh"))
    }

    @Test
    fun `a page with its address stands as words, too many words come as a file, and an odd bundle brings nothing`() {
        val phone = Kept()
        assertNull(phone.takes(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SUBJECT, "How to choose").putExtra(Intent.EXTRA_TEXT, "https://example.com/a")))
        assertEquals("How to choose\n\nhttps://example.com/a", phone.share!!.text)
        assertNull(phone.takes(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "word ".repeat(20_000))))
        assertEquals("" to listOf("Shared text.txt"), phone.share!!.run { text to files.map { it.name } })
        assertEquals("There was nothing in it that Score takes.", phone.takes(Intent(Intent.ACTION_SEND)))
        assertNull(app.given(null))
        // What came before still waits for its answer.
        assertEquals(1, phone.share!!.files.size)
    }

    @Test
    fun `without a link nothing is taken, and the app that shared hears nothing of Score`() {
        val phone = Kept(isLinked = false)
        assertEquals(NOT_LINKED, runBlocking { phone.take(Handed(texts = listOf("secret"))) })
        assertTrue(phone.folder.walk().none(File::isFile))
        val window = shares(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "hi"))
        assertEquals(NOT_LINKED, ShadowToast.getTextOfLatestToast())
        assertNull(shadowOf(window).nextStartedActivity)
        assertEquals(android.app.Activity.RESULT_CANCELED, shadowOf(window).resultCode)
    }

    private fun shares(intent: Intent, saved: Bundle? = null): ShareIn {
        val window = Robolectric.buildActivity(ShareIn::class.java, intent).run { if (saved == null) setup() else setup(saved) }
        val until = System.currentTimeMillis() + 10_000
        while (!window.get().isFinishing && System.currentTimeMillis() < until) { Thread.sleep(20); shadowOf(Looper.getMainLooper()).idle() }
        assertTrue(window.get().isFinishing)
        return window.get()
    }

    @Test
    @Config(application = Linked::class)
    fun `taken over, the app opens and is told nothing by the way, and started anew by Android it takes nothing twice`() {
        val phone = Kept()
        (app as Linked).made = phone
        val intent = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Words of others")
        val next = shadowOf(shares(intent)).nextStartedActivity
        assertEquals(MainActivity::class.java.name to null, next.component!!.className to next.extras)
        assertEquals("Words of others", phone.share!!.text)
        val first = phone.share
        assertNull(shadowOf(shares(intent, Bundle())).nextStartedActivity)
        assertEquals(first, phone.share)
        // It may have been in the middle, and nobody else knows.
        assertEquals("Android stopped this before Score had it. Share it again.", ShadowToast.getTextOfLatestToast())
    }

    /** Hands over an address and never the bytes, until `goes`. */
    private fun silent(name: String, asked: CountDownLatch, goes: CountDownLatch): Intent {
        val uri = Uri.parse("content://others/$name.txt")
        shadowOf(app.contentResolver).registerInputStreamSupplier(uri) { asked.countDown(); goes.await(); "late".byteInputStream() }
        return Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM, uri)
    }

    private fun toast(ofLast: ShareIn): String? {
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(61))
        assertTrue(ofLast.isFinishing)
        return ShadowToast.getTextOfLatestToast()
    }

    @Test
    @Config(application = Linked::class)
    fun `any number of shares that never answer leave Score its threads, and end after a minute with a sentence`() {
        val phone = Kept()
        (app as Linked).made = phone
        val (asked, goes) = CountDownLatch(1) to CountDownLatch(1)
        try {
            val first = Robolectric.buildActivity(ShareIn::class.java, silent("0", asked, goes)).setup().get()
            assertTrue(asked.await(10, java.util.concurrent.TimeUnit.SECONDS))
            assertFalse(first.isFinishing)
            assertEquals(ShareIn.NOT_HANDED_OVER, toast(first))
            val others = List(80) { n -> Robolectric.buildActivity(ShareIn::class.java, silent("${n + 1}", asked, goes)).setup().get() }
            // What the rest of Score does: its store, its files, its connections.
            val done = CountDownLatch(20)
            repeat(20) { CoroutineScope(Dispatchers.IO).launch { done.countDown() } }
            assertTrue(done.await(10, java.util.concurrent.TimeUnit.SECONDS))
            assertEquals(ShareIn.HELD_UP, toast(others.last()))
            assertTrue(others.all { it.isFinishing })
        } finally {
            goes.countDown()
        }
        assertNull(phone.share)
        // They let go, and the next one is taken.
        assertEquals(MainActivity::class.java.name, shadowOf(shares(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "After it"))).nextStartedActivity.component!!.className)
        assertEquals("After it" to emptySet<String>(), phone.share!!.text to phone.files)
    }

    @Test
    @Config(application = Linked::class)
    fun `when Android ends it in the middle, the rest doesn't come after all`() {
        val phone = Kept()
        (app as Linked).made = phone
        val (asked, goes) = CountDownLatch(1) to CountDownLatch(1)
        val window = Robolectric.buildActivity(ShareIn::class.java, silent("cut", asked, goes)).setup()
        assertTrue(asked.await(10, java.util.concurrent.TimeUnit.SECONDS))
        window.pause().stop().destroy()
        goes.countDown()
        Thread.sleep(300)
        assertEquals(null to emptySet<String>(), phone.share to phone.files)
    }

    class Linked : CompanionApp() {
        var made: Phone? = null
        override val phone get() = checkNotNull(made)
    }

    @Test
    fun `unlinked while it was copied, nothing is left for whoever links the phone next`() {
        val phone = Kept()
        val file = Picked("a.txt") { phone.isLinked = false; Content("a.txt", false, "secret".byteInputStream()) }
        assertEquals(NOT_LINKED, runBlocking { phone.take(Handed(files = listOf(file))) })
        assertEquals(null to emptySet<String>(), phone.share to phone.files)
    }

    @Test
    fun `when it took too long, what comes after all stays out and leaves no file`() {
        val phone = Kept()
        val asked = CompletableDeferred<Unit>()
        val goes = CountDownLatch(1)
        fun file(name: String, first: () -> Unit) = Picked(name) { first(); Content(name, false, name.byteInputStream()) }
        val job = CoroutineScope(Dispatchers.IO).launch { phone.take(Handed(files = listOf(file("a.txt") { }, file("b.txt") { asked.complete(Unit); goes.await() }))) }
        runBlocking {
            asked.await()
            job.cancel()
            goes.countDown()
            job.join()
        }
        assertEquals(null to emptySet<String>(), phone.share to phone.files)
    }
}
