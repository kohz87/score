package app.score.companion

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import app.score.companion.core.Base64Url
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Share
import app.score.companion.files.forNote
import app.score.companion.model.AppModel
import app.score.companion.model.Brought
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Phone
import app.score.companion.model.Reading
import app.score.companion.model.Stand
import app.score.companion.model.WrittenNote
import app.score.companion.model.bring
import app.score.companion.ui.note.treeOf
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Duration
import kotlin.coroutines.CoroutineContext
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What a review found in the model of Knowledge, each as it happened: forgetting, unlinking, what is said, names and titles. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class NoteKeepingTest {
    private val said = mutableListOf<String>()
    private val folder: File = newFolder()
    private val score = MadeUpScore().apply { notes[PATH] = Kept("First line\n\nSecond line\n\nThird line\n") }
    private var here = NotesHere(score, folder, say = said::add)
    private val notes get() = here.notes
    private val page = Page(PageKind.NOTE, PATH)

    private fun pass(ms: Long) = repeat((ms / 100).toInt()) { here.time += 100.milliseconds; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)) }
    private fun open(): WrittenNote { notes.show(true, page); pass(100); return notes.saving.find(PATH)!! }
    private fun WrittenNote.type(words: String) = page!!.run { toEnd(); laid.ids.last().let { id -> field(id).edit { append(words) }; hear(id) } }
    private fun quick(): WrittenNote { notes.show(true, Page(PageKind.QUICK_NOTE)); return notes.quick() }
    private class Slow(private val ms: Long) : CoroutineDispatcher() {
        override fun dispatch(context: CoroutineContext, block: Runnable) { Handler(Looper.getMainLooper()).postDelayed(block, ms) }
    }

    /** Score's etag is that of the note, so it is another one after each fact that goes. */
    private fun memories(vararg all: String): Pair<MutableList<String>, MutableList<String>> {
        val facts = all.toMutableList()
        val gone = mutableListOf<String>()
        here.says = { ask -> when {
            ask.path.endsWith("/forget") -> { val line = Regex("\"line\":\"(\\w+)\"").find(ask.json!!)!!.groupValues[1]; facts -= line; gone += line; Attempt.Answer(204, false, "") }
            ask.path.contains("/memory/") -> Attempt.Answer(200, true, """{"state":"ready","kept":"score","git":"no","facts":[""" + facts.joinToString(",") { """{"path":"Memory/lead/a.md","line":"$it","text":"$it","etag":"m${gone.size}","from":{"words":"x","at":"2026-12-25T17:10:00Z","chatId":null}}""" } + "]}")
            else -> null
        } }
        notes.show(true, Page(PageKind.MEMORY, "lead"))
        pass(200)
        return facts to gone
    }

    @Test
    fun `each forgotten line has its own eight seconds and its own Undo, whatever is read meanwhile`() {
        val (_, gone) = memories("One", "Two", "Three")
        val own = notes.remembered
        fun fact(line: String) = own.linesOf("lead").single { it.fact.line == line }
        own.forget("lead", fact("One"))
        pass(3_000)
        own.forget("lead", fact("Two"))
        pass(5_500)
        assertEquals(listOf("One"), gone)
        assertTrue("Undo stands beside what will be forgotten", own.isGoing(fact("Two")))
        own.undo(fact("Two"))
        pass(9_000)
        assertEquals("Undone in time", listOf("One"), gone)
        own.forget("lead", fact("Two"))
        pass(8_500)
        assertEquals(listOf("One", "Two"), gone)
        assertEquals(listOf("Three"), own.of("lead")!!.facts.map { it.line })
    }

    @Test
    fun `a forget that the end of the app cut off is done at the next start, and said`() {
        score.fact("lead", "One", "Learned")
        score.fact("lead", "Two", "Learned")
        notes.show(true, Page(PageKind.MEMORY, "lead"))
        pass(200)
        notes.remembered.forget("lead", notes.remembered.linesOf("lead")[0])
        pass(3_000)
        here.end()
        assertEquals(2, score.memory.getValue("lead").size)
        said.clear()
        here = NotesHere(score, folder, say = said::add)
        pass(9_000)
        assertEquals(listOf("Two"), score.memory.getValue("lead").map { it.text })
        assertEquals(1, here.asked.count { it.endsWith("/forget") })
        assertEquals(listOf("A memory you had forgotten before the app ended is gone from Score now."), said)
        assertFalse(File(folder, "notes").exists())
    }

    @Test
    fun `the same words twice go together or stay together, for Score forgets words`() {
        val (_, gone) = memories("One", "Same", "Same")
        val own = notes.remembered
        val (first, second) = own.linesOf("lead").filter { it.fact.line == "Same" }
        own.forget("lead", first)
        pass(2_000)
        own.forget("lead", second)
        pass(7_000)
        assertTrue("The second has two seconds more", own.isGoing(second))
        assertEquals(emptyList<String>(), gone)
        own.undo(second)
        pass(2_000)
        assertEquals("One of them was to stay", emptyList<String>(), gone)
        assertFalse(own.isGone(first))
        assertEquals(1, said.count { "only together" in it })
        own.forget("lead", first)
        own.forget("lead", second)
        pass(9_000)
        assertEquals(listOf("Same"), gone)
    }

    @Test
    fun `letters written while Score deletes the note stay`() {
        val one = open()
        here.says = { if (it.path.endsWith("/notes/delete")) { delay(500); null } else null }
        notes.delete(one) { notes.show(true, Page(PageKind.KNOWLEDGE)) }
        pass(200)
        one.type("Late words")
        pass(2_000)
        assertFalse(PATH in score.notes)
        assertTrue("${here.phone.drafts.all.value.map { it.now.text }}", here.phone.drafts.all.value.any { "Late words" in it.now.text })
        assertTrue(notes.saving.waiting.single().stand is Stand.Gone)
    }

    @Test
    fun `letters written while the copy for Keep both goes to a slow disk are in the copy`() {
        here.end()
        here = NotesHere(score, folder, wrap = { plain -> object : Phone by plain {
            override val drafts = Drafts(SealedFile(File(folder, "notes"), NoSealer, 9_000_000), Vault(File(folder, "note-files")), Slow(300))
        } }, say = said::add)
        pass(1_000)
        val one = open()
        fun first(words: String) = one.page!!.run { hear(laid.ids[0]); field(laid.ids[0]).edit { replace(0, 5, words) }; hear(laid.ids[0]) }
        first("Mine!")
        score.note(PATH).put("Theirs line\n\nSecond line\n\nThird line\n", "builder")
        pass(4_000)
        assertTrue(one.stand is Stand.Choose)
        notes.saving.keepBoth(one)
        pass(100)
        first("Later")
        pass(8_000)
        assertEquals("Theirs line\n\nSecond line\n\nThird line\n", score.note(PATH).text)
        assertEquals("Later line\n\nSecond line\n\nThird line\n", score.notes.entries.single { "from this phone" in it.key }.value.text)
    }

    @Test
    fun `what Score couldn’t keep of the other text is said`() {
        val one = open()
        one.page!!.run { hear(laid.ids[0]); field(laid.ids[0]).edit { replace(0, 5, "Mine") }; hear(laid.ids[0]) }
        score.note(PATH).put("Theirs line\n\nSecond line\n\nThird line\n", "builder")
        pass(2_000)
        assertTrue(one.stand is Stand.Choose)
        here.says = { ask -> if (ask.path.endsWith("/notes/save")) (score.answer(ask) as Attempt.Answer).let { Attempt.Answer(it.status, true, it.body.replace("committed", "failed")) } else null }
        notes.saving.useMine(one)
        pass(1_000)
        assertEquals(listOf("Yours is saved. Score couldn’t keep the other text in Older versions."), said)
    }

    @Test
    fun `folders that differ in capitals alone are both there`() {
        score.notes["work/a.md"] = score.Kept("a")
        score.notes["Work/b.md"] = score.Kept("b")
        notes.show(true, Page(PageKind.KNOWLEDGE))
        pass(500)
        val rows = treeOf(notes.all!!, { true }, { false }) { it }
        assertEquals(listOf("Work", "work"), rows.filter { it.name.equals("work", true) }.map { it.name })
        assertTrue(rows.any { it.key == "work/a.md" } && rows.any { it.key == "Work/b.md" })
    }

    @Test
    fun `Saved is only said when Score has it`() {
        here.isThere = false
        quick().type("Milk")
        assertTrue(notes.save(notes.quick()))
        pass(1_000)
        assertEquals(listOf("Kept on this phone. It is saved when Score answers."), said)
        said.clear()
        here.isThere = true
        pass(20_000)
        assertEquals(listOf("Saved in Inbox"), said)
        assertTrue("Inbox/Milk.md" in score.notes)
        said.clear()
        quick().type("Bread")
        notes.save(notes.quick())
        pass(500)
        assertEquals(listOf("Saved in Inbox"), said)
    }

    @Test
    fun `a new note that Score refuses is said to be on the phone, and can be saved with another title`() {
        val one = quick()
        one.type("Milk")
        here.says = { if (it.path.endsWith("/notes") && it.method == "POST") Attempt.Answer(400, true, """{"error":{"code":"invalid_request","message":"Not understood."}}""") else null }
        notes.save(one)
        pass(5_000)
        assertTrue(one.stand is Stand.Refused)
        assertTrue("$said", said.none { it.startsWith("Saved") })
        here.says = { null }
        notes.saving.asNew(one)
        pass(1_000)
        assertEquals("Milk", score.note("Inbox/Milk.md").text)
    }

    @Test
    fun `a title is cut to what Score takes, and never through an emoji`() {
        val one = quick()
        one.type("Milk")
        notes.saving.name(one, "t".repeat(299) + "😀" + "t".repeat(100))
        notes.save(one)
        pass(2_000)
        assertEquals(listOf("t".repeat(299)), score.notes.keys.filter { "ttt" in it }.map { it.removePrefix("Inbox/").removeSuffix(".md") })
        // Its copy after a conflict has more words behind the title.
        val long = "Inbox/" + "n".repeat(295) + ".md"
        score.notes[long] = score.Kept("mine")
        notes.show(true, Page(PageKind.NOTE, long))
        pass(200)
        val other = notes.saving.find(long)!!
        other.type("X")
        score.note(long).put("theirs")
        pass(2_000)
        assertTrue(other.stand is Stand.Choose)
        notes.saving.keepBoth(other)
        pass(1_000)
        val copy = score.notes.keys.single { it.endsWith(", from this phone.md") }
        assertEquals(300, copy.removePrefix("Inbox/").removeSuffix(".md").length)
    }

    @Test
    fun `the present name of a note goes before the old one of another`() {
        val one = open()
        notes.move(one, "Home")
        pass(300)
        assertEquals("While nothing is there the old name still leads to it", one, notes.saving.find(PATH))
        score.notes[PATH] = score.Kept("Another one, new here")
        notes.show(true, page)
        pass(500)
        assertEquals("Another one, new here", notes.saving.find(PATH)!!.page!!.laid.text)
    }

    @Test
    fun `unlinking while a shared picture is painted leaves nothing, and the next Score hears of nothing`() {
        for (after in 0L..1_200L step 100) {
            here.end()
            here = NotesHere(score, folder, io = Slow(200), say = said::add)
            pass(1_000)
            val brought = here.phone.vault.bring(forNote("a.jpg") { jpeg() }) as Brought.Here
            notes.take(Share("00000000-0000-4000-8000-000000000000", 0, "A secret that was shared", listOf(brought.file), null), "") { }
            pass(after)
            var isOver = false
            CoroutineScope(Dispatchers.Main.immediate).launch { notes.forget(); isOver = true }
            pass(5_000)
            assertTrue(isOver)
            nothingLeft("After $after ms")
        }
        val asked = mutableListOf<String>()
        notes.begin(Reading(Door(listOf(Address("10.0.0.2", 1)), null, { object : Road {
            override suspend fun ask(ask: Ask): Attempt { asked += "${ask.method} ${ask.path}"; return Attempt.Silence(Failure(Why.NO_ANSWER, "C")) }
            override fun close() = Unit
        } }), here.phone::now))
        pass(3_000)
        assertTrue("$asked", asked.none { it.startsWith("POST") })
    }

    @Test
    fun `the app’s own way out of the link waits for what is painted, and then deletes it`() {
        for (after in listOf(0L, 100L, 300L, 500L, 900L, 1_500L)) {
            var record: LinkRecord? = LinkRecord(Base64Url.of(ByteArray(32) { 7 }), listOf(Address("10.0.0.1", 1)), null)
            val folder = newFolder()
            val phone = object : Phone by PlainPhone(folder) {
                override val hasScreenLock = true
                override fun link() = record
                override fun identity() = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
                override fun forget() { record = null }
            }
            val asked = mutableListOf<String>()
            val road = object : Road {
                override suspend fun ask(ask: Ask): Attempt { asked += "${ask.method} ${ask.path}"; return Attempt.Silence(Failure(Why.NO_ANSWER, "C")) }
                override fun close() = Unit
            }
            val model = AppModel(phone, { link, _ -> Reading(Door(link.home, link.outside, { road }), phone::now) }, Slow(200))
            model.cameToScreen()
            pass(1_000)
            model.unlocked()
            pass(1_000)
            val brought = phone.vault.bring(forNote("a.jpg") { jpeg() }) as Brought.Here
            model.notes.take(Share("00000000-0000-4000-8000-000000000000", 0, "A secret that was shared", listOf(brought.file), null), "") { }
            model.notes.put(model.notes.quick(), listOf(forNote("b.jpg") { jpeg() }))
            pass(after)
            asked.clear()
            model.unlink()
            pass(6_000)
            assertEquals("The phone gave up the link", null, record)
            assertEquals("After $after ms", emptyList<Any>(), phone.drafts.all.value)
            assertFalse("After $after ms", File(folder, "notes").exists())
            assertEquals("After $after ms", emptyList<String>(), File(folder, "note-files").list().orEmpty().toList())
        }
    }

    private fun nothingLeft(at: String) {
        assertEquals(at, emptyList<Any>(), here.phone.drafts.all.value)
        assertFalse(at, File(folder, "notes").exists())
        assertEquals(at, emptyList<String>(), File(folder, "note-files").list().orEmpty().toList())
    }
    private fun jpeg() = ByteArrayOutputStream().also { Bitmap.createBitmap(300, 200, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()

    private companion object { const val PATH = "Inbox/Written.md" }
}
