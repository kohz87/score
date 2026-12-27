package app.score.companion

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Looper
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.core.note.PICTURE
import app.score.companion.files.FOR_NOTE
import app.score.companion.files.forNote
import app.score.companion.files.taken
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stand
import app.score.companion.model.WrittenNote
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Duration
import kotlin.random.Random
import kotlin.time.Duration.Companion.milliseconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Knowledge over a made-up Score, without its pages: saving when answers are lost, the app ends or somebody else writes, and pictures. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class NotesTest {
    private val said = mutableListOf<String>()
    private val folder: File = newFolder()
    private val score = MadeUpScore().apply { notes[PATH] = Kept("First line\n\nSecond line\n\nThird line\n") }
    private var here = NotesHere(score, folder, say = said::add)
    private val notes get() = here.notes
    private val page = Page(PageKind.NOTE, PATH)

    private fun pass(ms: Long) = repeat((ms / 100).toInt()) { here.time += 100.milliseconds; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)) }
    private fun again() { here.end(); here = NotesHere(score, folder, say = said::add); pass(100) }
    private fun open(): WrittenNote { notes.show(true, page); pass(100); return notes.saving.find(PATH)!! }
    private fun WrittenNote.type(words: String) = page!!.run { toEnd(); laid.ids.last().let { id -> field(id).edit { append(words) }; hear(id) } }
    private fun WrittenNote.typeAt(before: String, words: String) = page!!.run { laid.ids.first().let { id -> field(id).run { edit { asCharSequence().indexOf(before).let { replace(it, it, words) } } }; hear(id) } }
    /** Score did it, and the phone never hears so. */
    private fun lost(ask: Ask): Attempt { score.answer(ask); return arrived(ask) }
    private fun arrived(ask: Ask): Attempt {
        Ask::class.java.methods.first { it.name.startsWith("setMayHaveArrived") }.invoke(ask, true)
        return Attempt.Silence(Failure(Why.NO_ANSWER, "C"))
    }

    @Test
    fun `any order of typing, lost answers, app ends and other writers loses no text`() {
        for (seed in 1..60) {
            val random = Random(seed)
            val score = MadeUpScore().apply { notes[PATH] = Kept("First line\n\nSecond line\n\nThird line\n") }
            val folder = newFolder()
            fun one(): WrittenNote? { notes.show(true, page); pass(100); return notes.saving.find(PATH) }
            fun lost(ask: Ask): Attempt { score.answer(ask); return arrived(ask) }
            fun begin() {
                here.end()
                here = NotesHere(score, folder, say = said::add)
                here.says = { ask -> when (random.nextInt(5)) { 0 -> lost(ask); 1 -> Attempt.Silence(Failure(Why.NO_ANSWER, "C")); else -> null } }
                pass(100)
            }
            begin()
            val written = mutableListOf<String>()
            val steps = mutableListOf<String>()
            repeat(25) { n ->
                when (random.nextInt(8)) {
                    0, 1, 2 -> one()?.takeIf { it.page != null }?.let { note -> "mine$n.".let { word -> if (random.nextBoolean()) note.type(word) else note.typeAt(listOf("First", "Second", "Third").filter { it in note.page!!.laid.text }.ifEmpty { return@let }.random(random), word); written += word; steps += word } }
                    3 -> { pass(400); begin(); steps += "end" }
                    4 -> score.notes[PATH]?.let { it.put(it.text.replaceFirst(listOf("First", "Second", "Third").random(random), "their$n."), "builder"); notes.moved(PATH); steps += "their$n" }
                    5 -> { notes.show(true, Page(PageKind.KNOWLEDGE)); steps += "closed" }
                    6 -> one()?.let { note -> if (note.stand is Stand.Choose) { if (random.nextBoolean()) notes.saving.keepBoth(note) else notes.saving.useMine(note); steps += "chosen" } }
                    else -> { pass(random.nextLong(100, 4_000)); steps += "waited" }
                }
            }
            pass(400)
            val everywhere = score.notes.values.flatMap { listOf(it.text) + it.versions.map { version -> version.text } } + here.phone.drafts.all.value.map { it.now.text }
            for (word in written) assertTrue("Seed $seed lost $word after $steps: $everywhere", everywhere.any { word in it })
            here.end()
        }
    }

    @Test
    fun `a lost answer is no other writer, and nobody is asked`() {
        val one = open()
        here.says = { if (it.path.endsWith("/save")) lost(it) else null }
        one.type("Fourth")
        pass(1_500)
        assertEquals("First line\n\nSecond line\n\nThird line\nFourth", score.note(PATH).text)
        here.says = { null }
        one.type(" line")
        pass(10_000)
        assertEquals("First line\n\nSecond line\n\nThird line\nFourth line", score.note(PATH).text)
        assertEquals(Stand.Quiet, one.stand)
        assertTrue(one.draft.isSaved)
        assertEquals(emptyList<String>(), said)
    }

    @Test
    fun `without Score the words wait on the phone, also through the end of the app, and go by themselves later`() {
        val one = open()
        here.isThere = false
        one.type("Offline")
        pass(1_500)
        assertEquals(Stand.Waits, one.stand)
        notes.show(true, Page(PageKind.KNOWLEDGE))
        assertEquals(listOf(one), notes.saving.waiting)
        assertEquals(1, here.state.value.unsavedNotes)
        here.end()
        here = NotesHere(score, folder, say = said::add)
        pass(500)
        assertEquals("First line\n\nSecond line\n\nThird line\nOffline", score.note(PATH).text)
        assertEquals(0, here.state.value.unsavedNotes)
        assertTrue(here.phone.drafts.all.value.isEmpty())
    }

    @Test
    fun `both at the same place, the person chooses, and each way loses nothing that wasn't given up`() {
        fun clash(): WrittenNote {
            score.notes.clear()
            score.notes[PATH] = score.Kept("One word\n")
            again()
            val one = open()
            score.note(PATH).put("One place\n", "builder")
            one.page!!.run { field(laid.ids[0]).edit { replace(4, 8, "thing") }; hear(laid.ids[0]) }
            pass(1_500)
            assertTrue("${one.stand}", one.stand is Stand.Choose)
            assertEquals("One place\n", score.note(PATH).text)
            return one
        }
        clash().let { notes.saving.keepBoth(it) }
        pass(1_500)
        assertEquals("One place\n", score.note(PATH).text)
        assertEquals("One thing\n", score.note("Inbox/Written, from this phone.md").text)
        assertEquals("One place\n", notes.saving.find(PATH)!!.page!!.laid.text)

        clash().let { notes.saving.useMine(it) }
        pass(1_500)
        assertEquals("One thing\n", score.note(PATH).text)
        assertTrue(score.note(PATH).versions.any { it.text == "One place\n" })

        clash().let { notes.saving.useTheirs(it) }
        pass(1_500)
        assertEquals("One place\n", score.note(PATH).text)
        assertEquals("One place\n", notes.saving.find(PATH)!!.page!!.laid.text)
    }

    @Test
    fun `a note deleted elsewhere is kept as a new one when something was written`() {
        val one = open()
        score.notes.remove(PATH)
        one.type("Still mine")
        pass(1_500)
        assertEquals(Stand.Gone, one.stand)
        notes.saving.asNew(one)
        pass(1_500)
        assertEquals("First line\n\nSecond line\n\nThird line\nStill mine", score.notes.values.single().text)
    }

    @Test
    fun `a copy of a hidden note says where it comes from, also after the end of the app, and a new note says nothing`() {
        score.notes[PATH] = score.Kept("One word\n", hidden = true)
        val one = open()
        score.note(PATH).put("One place\n", "builder")
        one.page!!.run { field(laid.ids[0]).edit { replace(4, 8, "thing") }; hear(laid.ids[0]) }
        pass(1_500)
        here.says = { if (it.path == "/app/v1/notes" && it.method == "POST") Attempt.Silence(Failure(Why.NO_ANSWER, "C")) else null }
        notes.saving.keepBoth(one)
        pass(1_000)
        assertEquals(setOf(PATH), score.notes.keys)
        again()
        pass(1_000)
        val copy = "Inbox/Written, from this phone.md"
        assertEquals(PATH, score.froms[copy])
        assertTrue(score.note(copy).hidden)

        // The copy itself is deleted elsewhere while somebody writes on it.
        notes.show(true, Page(PageKind.NOTE, copy))
        pass(200)
        val second = notes.saving.find(copy)!!
        score.notes.remove(copy)
        second.type("more")
        pass(1_500)
        notes.saving.asNew(second)
        pass(1_500)
        assertEquals(copy, score.froms.getValue(score.notes.keys.last()))
        assertTrue(score.notes.values.all { it.hidden })

        notes.create("Shopping")
        pass(2_000)
        assertNull(score.froms.getValue("Inbox/Shopping.md"))
        assertTrue(!score.note("Inbox/Shopping.md").hidden)
    }

    private fun large(side: Int) = ByteArrayOutputStream().also { Bitmap.createBitmap(side, side / 2, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()

    @Test
    fun `a picture goes in at the caret, repainted, small enough, and waits in the draft without Score`() {
        val one = open()
        // The mark of a file with a place: what comes out is painted anew, so nothing of the old file is left.
        val source = large(4_000).let { it.copyOf(2) + byteArrayOf(0xFF.toByte(), 0xE1.toByte(), 0, 14) + "Exif PLACE!".toByteArray() + byteArrayOf(0) + it.drop(2) }
        here.isThere = false
        one.page!!.go = null
        notes.put(one, listOf(forNote("IMG_1.jpg") { source }))
        pass(1_500)
        val waiting = one.draft.now.pictures.single().picture
        assertNotNull(waiting.file)
        assertEquals(Stand.Waits, one.stand)
        assertEquals(1, one.page!!.laid.note.pictures.size)
        // Through the end of the app too.
        notes.show(true, null)
        here.end()
        here = NotesHere(score, folder, say = said::add)
        pass(1_000)
        val there = score.note(PATH).pictures.values.single()
        assertEquals("image/jpeg", there.type)
        assertTrue("PLACE" !in there.bytes.toString(Charsets.ISO_8859_1))
        val size = BitmapFactory.Options().also { it.inJustDecodeBounds = true; BitmapFactory.decodeByteArray(there.bytes, 0, there.bytes.size, it) }
        assertTrue("${size.outWidth} × ${size.outHeight}", maxOf(size.outWidth, size.outHeight) <= FOR_NOTE.side && there.bytes.size <= FOR_NOTE.bytes)
        assertTrue(PICTURE in score.note(PATH).text)
        // Until the app starts anew: Undo may want it back.
        again()
        assertEquals("Nothing of it stays on the phone", emptyList<File>(), File(folder, "note-files").walk().filter { it.isFile }.toList())
    }

    @Test
    fun `a picture that Score refuses is left out with a sentence, and the words go`() {
        val one = open()
        here.says = { if (it.path.endsWith("/files")) MadeUpScore.refused(415, "unsupported_type", "Only PNG, JPEG, GIF and WebP pictures can stand in a note.") else null }
        one.type("Words")
        notes.put(one, listOf(taken(Bitmap.createBitmap(40, 30, Bitmap.Config.ARGB_8888), FOR_NOTE)))
        pass(8_000)
        assertTrue(score.note(PATH).text.contains("Words"))
        assertTrue(score.note(PATH).pictures.isEmpty())
        assertTrue("$said", said.any { it.startsWith("Score didn’t take a picture: Only PNG") })
        assertTrue(one.draft.isSaved)
        assertTrue(one.page!!.laid.note.pictures.isEmpty())
    }

    @Test
    fun `what is no picture says so, and nothing is added`() {
        val one = open()
        notes.put(one, listOf(forNote("a.jpg") { "no picture".toByteArray() }))
        pass(500)
        assertEquals(1, said.size)
        assertTrue(one.draft.isSaved)
        assertTrue(notes.adding.isEmpty())
    }

    @Test
    fun `a new note from a lost answer stands in Score once, and an empty one not at all`() {
        here.says = { if (it.path == "/app/v1/notes" && it.method == "POST" && score.notes.size == 1) lost(it) else null }
        val id = notes.create("Shopping")
        notes.show(true, Page(PageKind.NOTE, id))
        notes.saving.find(id)!!.type("Milk")
        pass(12_000)
        assertEquals(setOf(PATH, "Inbox/Shopping.md"), score.notes.keys)
        assertEquals("Milk", score.note("Inbox/Shopping.md").text)
        notes.show(true, Page(PageKind.QUICK_NOTE))
        notes.show(true, null)
        pass(2_000)
        assertEquals(2, score.notes.size)
        assertNull(notes.saving.quick)
    }

    @Test
    fun `a quick note stays through the end of the app and goes only by Save`() {
        notes.show(true, Page(PageKind.QUICK_NOTE))
        assertEquals(false, notes.save(notes.quick()))
        assertEquals("Write something first", said.last())
        notes.quick().type("- [ ] Ask about the lamp\nmore")
        pass(1_000)
        again()
        pass(2_000)
        assertEquals(1, score.notes.size)
        notes.show(true, Page(PageKind.QUICK_NOTE))
        assertEquals(true, notes.save(notes.quick()))
        pass(1_000)
        assertEquals("Saved in Inbox", said.last())
        assertEquals("- [ ] Ask about the lamp\nmore", score.note("Inbox/Ask about the lamp.md").text)
    }

    @Test
    fun `moved, tagged, deleted and brought back, each once, also when the answer is lost`() {
        val one = open()
        one.type("Mine")
        // What is written goes first.
        notes.tag(one, add = listOf("work"))
        pass(200)
        assertEquals(listOf("work"), score.note(PATH).tags)
        assertTrue(score.note(PATH).text.endsWith("Mine"))
        here.says = { if (it.path.endsWith("/move")) lost(it) else null }
        notes.move(one, "Home")
        pass(200)
        assertTrue("$said", said.last().startsWith("Score didn’t answer"))
        here.says = { null }
        notes.move(one, "Home")
        pass(200)
        assertEquals("Moved to Home", said.last())
        assertEquals("Home/Written.md", one.draft.path)
        var isLeft = false
        notes.delete(one) { isLeft = true }
        pass(200)
        assertTrue(isLeft)
        assertTrue(score.notes.isEmpty())
        val gone = notes.gone!!
        notes.bringBack(gone.path, gone.commit)
        pass(200)
        assertTrue(score.note("Home/Written.md").text.endsWith("Mine"))
        assertNull(notes.gone)
    }

    @Test
    fun `forgetting waits eight seconds for Undo, and leaving the page is no Undo`() {
        score.fact("lead", "One", "Learned")
        score.fact("lead", "Two", "Learned")
        val memory = Page(PageKind.MEMORY, "lead")
        notes.show(true, memory)
        pass(200)
        val facts = notes.remembered.linesOf("lead")
        notes.remembered.forget("lead", facts[0])
        pass(7_000)
        assertEquals(2, score.memory.getValue("lead").size)
        notes.remembered.undo(facts[0])
        pass(3_000)
        assertEquals(2, score.memory.getValue("lead").size)
        notes.remembered.forget("lead", facts[0])
        pass(9_000)
        assertEquals(listOf("Two"), score.memory.getValue("lead").map { it.text })
        notes.remembered.forget("lead", facts[1])
        notes.show(true, null)
        pass(500)
        assertEquals(0, score.memory.getValue("lead").size)
    }

    @Test
    fun `an older Score and a Knowledge that is off are said, and what is written waits`() {
        val one = open()
        here.says = { MadeUpScore.refused(503, "knowledge_off", "Knowledge isn’t on in this Score.") }
        one.type("Mine")
        pass(1_500)
        assertTrue(!one.draft.isSaved)
        notes.list(true)
        pass(100)
        assertEquals("Knowledge isn’t on in this Score.", notes.trouble)
        here.says = { null }
        pass(5_000)
        assertTrue(score.note(PATH).text.endsWith("Mine"))
    }

    private companion object { const val PATH = "Inbox/Written.md" }
}
