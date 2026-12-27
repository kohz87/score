package app.score.companion.core.contract

import app.score.companion.core.SoftApproval
import app.score.companion.core.api.Note
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Address
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.note.Change
import app.score.companion.core.note.Desk
import app.score.companion.core.note.Ended
import app.score.companion.core.note.Forget
import app.score.companion.core.note.NewNote
import app.score.companion.core.note.NoteDraft
import app.score.companion.core.note.NotePicture
import app.score.companion.core.note.NoteSaver
import app.score.companion.core.note.PICTURE
import app.score.companion.core.note.Placed
import app.score.companion.core.softIdentity
import app.score.companion.core.talk.Enclosed
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import javax.imageio.ImageIO
import kotlin.random.Random
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okio.BufferedSink
import org.junit.AfterClass
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.BeforeClass
import org.junit.Test

/** Notes and memory against the real door and a real Knowledge of made-up notes: each route once, and saving over a wire that breaks. */
class NotesWithScoreTest {
    companion object {
        private val started = lazy { RealScore() }
        private val score by started
        private val identity = softIdentity()
        private val code by lazy {
            val code = (readLinkCode(score.tell("code").jsonObject["code"]!!.jsonPrimitive.content) as Scanned.Good).code
            check(runBlocking { Linker(identity, "x", SoftApproval(), againMs = 50).link(code) { score.tell("confirm $it") } } == null)
            code
        }
        private fun api(port: Int = code.home.first().port) =
            ScoreApi(Door(listOf(Address("127.0.0.1", port)), null, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, 8_000)) }, againMs = 1))

        /** Only where Score's side of it isn't in the repository yet; with it nothing here is left out. */
        @BeforeClass
        @JvmStatic
        fun isThere() = assumeTrue("This repository has no notes for phones yet", File(System.getProperty("score.repository"), "packages/contract/src/phone-notes.ts").exists())

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    private val api = api()
    private val notes = api.notes
    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())
    private fun Told<*>.refusal(): String = (this as? Told.Refused)?.code ?: throw AssertionError(toString())
    private fun key() = UUID.randomUUID().toString()
    /** Score takes one saving a second from a phone. */
    private suspend fun <T> paced(ask: suspend () -> Told<T>): Told<T> {
        repeat(20) { val told = ask(); if (told !is Told.Refused || told.code != "busy") return told; delay(1_100) }
        throw AssertionError("busy all the time")
    }
    private fun wrote(path: String, body: String) { score.tell("note " + JsonObject(mapOf("path" to JsonPrimitive(path), "body" to JsonPrimitive(body)))) }
    private fun written(path: String): String? = score.tell("written $path").let { if (it is JsonNull) null else it.jsonObject.getValue("body").jsonPrimitive.content }
    private suspend fun read(path: String): Note = notes.note(path).good()

    @Test
    fun `the list, the search and a note are as Score has them`() = runBlocking {
        wrote("Projects/Hosting.md", "Three plans.\n\nThe harbour one is cheap. See [[Welcome]] and [[Nowhere]].\n")
        val all = notes.all().good()
        assertTrue(all.notes.any { it.path == "Projects/Hosting.md" && !it.hidden })
        assertTrue("Projects" in all.folders)
        assertFalse(all.more)
        assertTrue("overview" in all.tags.map { it.tag })
        val found = notes.search("harbour").good()
        assertEquals(listOf("Projects/Hosting.md"), found.items.map { it.path })
        assertEquals(listOf("harbour"), found.items.single().line.filter { it.hit }.map { it.text.lowercase() })
        val note = read("Projects/Hosting.md")
        assertEquals("Three plans.\n\nThe harbour one is cheap. See [[Welcome]] and [[Nowhere]].\n", note.text)
        assertEquals("name", note.titleFrom)
        assertEquals(null, note.readOnly)
        assertEquals(mapOf("Welcome" to "Welcome.md", "Nowhere" to null), note.links.associate { it.target to it.path })
        assertTrue("Projects/Hosting.md" in read("Welcome.md").linkedFrom.map { it.path })
        assertEquals("not_found", notes.note("Projects/Never.md").refusal())
    }

    @Test
    fun `a saving goes onto the text it knows and nothing else, and Older versions brings the one before back`() = runBlocking {
        val path = "Inbox/Saved.md"
        wrote(path, "One\n\nTwo 😀 three\n")
        val note = read(path)
        val at = note.text.indexOf("three")
        val saved = paced { notes.save(path, note.etag, listOf(Change(0, 3, "Uno"), Change(at, at + 5, "tres"))).told }.good()
        assertEquals(true, saved.isKept)
        assertEquals("Uno\n\nTwo 😀 tres\n", written(path))
        assertEquals(saved.etag, read(path).etag)
        assertEquals("changed", paced { notes.save(path, note.etag, listOf(Change(0, 0, "x"))).told }.refusal())
        val tagged = notes.tag(path, listOf("hosting"), emptyList()).good()
        assertEquals(listOf("hosting"), tagged.tags)
        assertEquals("The tags are no part of the text", "Uno\n\nTwo 😀 tres\n", read(path).text)
        val versions = notes.versions(path).good().items
        val first = versions.last()
        assertEquals("One\n\nTwo 😀 three\n", notes.version(path, first.commit).good().text)
        val back = notes.restore(key(), path, read(path).etag, first.commit).good()
        assertEquals(back.etag, read(path).etag)
        assertEquals("One\n\nTwo 😀 three\n", read(path).text)
    }

    @Test
    fun `a new note, a move, a delete and its Undo each happen once with the same key`() = runBlocking {
        val new = NewNote(key(), "Inbox", "Milk: and bread", "Milk\n")
        val made = notes.make(new).good()
        assertEquals(made.id, notes.make(new).good().id)
        assertEquals(1, notes.all().good().notes.count { "Milk" in it.path })
        assertFalse(made.nowHidden)
        val (moving, to) = key() to "Projects/Milk.md"
        val etag = read(made.id).etag
        val moved = notes.move(moving, made.id, etag, to).good()
        assertEquals(listOf(to, moved.etag), notes.move(moving, made.id, etag, to).good().let { listOf(it.path, it.etag) })
        assertEquals("exists", notes.make(NewNote(key(), "Inbox", "Other", "x")).good().let { other -> notes.move(key(), other.id, read(other.id).etag, to) }.refusal())
        val deleting = key()
        val commit = notes.delete(deleting, to, moved.etag).good().commit
        assertEquals(commit, notes.delete(deleting, to, moved.etag).good().commit)
        assertNull(written(to))
        assertTrue(notes.deleted().good().items.any { it.path == to && it.commit == commit })
        val bringing = key()
        val back = notes.bringBack(bringing, to, commit).good()
        assertEquals(to, back.path)
        assertFalse("Agents read it before and read it now", back.nowHidden)
        assertEquals(back.etag, notes.bringBack(bringing, to, commit).good().etag)
        assertEquals("Milk\n", written(to))
    }

    @Test
    fun `the copy of a note that no agent may read is closed to them too`() = runBlocking {
        wrote("Inbox/Mine.md", "For me alone\n")
        score.tell("closed Inbox/Mine.md")
        assertTrue(read("Inbox/Mine.md").hidden)
        val copy = notes.make(NewNote(key(), "Inbox", "Mine, from this phone", "For me alone\n", from = "Inbox/Mine.md")).good()
        assertFalse("Its text was closed to agents before, so nothing changed for them", copy.nowHidden)
        assertTrue(read(copy.id).hidden)
        assertFalse(read(copy.id).mainAgentReads)
    }

    @Test
    fun `a picture goes into the text and comes back byte for byte`() = runBlocking {
        val path = "Inbox/Picture.md"
        wrote(path, "Above\n\nBelow\n")
        val bytes = ByteArrayOutputStream().also { ImageIO.write(BufferedImage(20, 10, BufferedImage.TYPE_INT_RGB), "png", it) }.toByteArray()
        val upload = api.upload(api.uploading("a.png", "image/png", object : Outgoing { override val size = bytes.size.toLong(); override fun writeTo(sink: BufferedSink) { sink.write(bytes) } })).good()
        val file = Enclosed(upload.id, "a.png", "image/png", bytes.size.toLong(), true, "k", upload.id)
        val change = Change(6, 6, "$PICTURE", listOf(Placed(0, NotePicture("", "image/png", bytes.size.toLong(), file = file))))
        paced { notes.save(path, read(path).etag, listOf(change)).told }.good()
        val note = read(path)
        assertEquals("Above\n$PICTURE\nBelow\n", note.text)
        assertEquals(6, note.pictures.single().at)
        assertArrayEquals(bytes, notes.picture(path, note.etag, note.pictures.single().n).good())
        assertEquals("changed", notes.picture(path, "older", 0).refusal())
    }

    @Test
    fun `what an agent remembers is corrected and forgotten for good`() = runBlocking {
        score.tell("fact Likes tea in the morning")
        score.tell("fact Moves house in May")
        val before = notes.memory("helper").good()
        assertEquals(listOf("ready", "score"), listOf(before.state, before.kept))
        val tea = before.facts.single { "tea" in it.text }
        assertEquals("memory", read(tea.path).readOnly)
        notes.correct("helper", key(), tea, "Likes coffee in the morning").good()
        assertEquals("changed", notes.correct("helper", key(), before.facts.single { "house" in it.text }, "Moves in June").refusal())
        val house = notes.memory("helper").good().facts.single { "house" in it.text }
        val forget = Forget("helper", house.path, house.line, key())
        notes.forget(forget).good()
        notes.forget(forget).good()
        assertEquals(listOf("Likes coffee in the morning"), notes.memory("helper").good().facts.map { it.text })
        assertTrue(notes.search("house").good().items.isEmpty())
    }

    /** The phone's side of one note, as short as it can be. */
    private class Paper(override var draft: NoteDraft) : Desk {
        override suspend fun keep() = true
        override fun take(changes: List<Change>) = true
        override fun wasJoined() = Unit
        override fun wasRead(note: Note) = Unit
        override suspend fun bring(file: Enclosed, trouble: (Told.Trouble) -> Unit): String? = null
        override suspend fun own(picture: NotePicture): Enclosed? = null
        override fun leftOut(words: String) = Unit
        override fun nowHidden() = Unit
        fun type(words: String) { draft = draft.now.text.length.let { draft.typed(Change(it, it, words)) } }
    }

    @Test
    fun `wherever the wire breaks, each note is made once and has every word once`() = runBlocking {
        val random = Random(20261227)
        Cutting(code.home.first().port).use { wire ->
            val papers = List(8) { n -> Paper(NoteDraft("cut$n", title = "cut $n", folder = "Inbox")).apply { type("Begun $n\n") } }
            repeat(3) { round ->
                wire.budget = { if (random.nextInt(3) == 0) Long.MAX_VALUE to Long.MAX_VALUE else 900L + random.nextInt(4_000) to 900L + random.nextInt(4_000) }
                for (paper in papers) { paper.type("Words of round $round. "); NoteSaver(api(wire.at).notes).send(paper) }
            }
            wire.budget = { Long.MAX_VALUE to Long.MAX_VALUE }
            for (paper in papers) {
                var tries = 0
                while (NoteSaver(api(wire.at).notes).send(paper) !is Ended.Saved) { assertTrue("${paper.draft}", tries++ < 30); delay(1_100) }
            }
            assertTrue("the wire has to break in the middle", wire.cuts.get() > 3)
            assertEquals(papers.size, notes.all().good().notes.count { it.path.startsWith("Inbox/cut ") })
            for ((n, paper) in papers.withIndex()) assertEquals("Begun $n\nWords of round 0. Words of round 1. Words of round 2. ", written(paper.draft.path!!))
        }
    }
}
