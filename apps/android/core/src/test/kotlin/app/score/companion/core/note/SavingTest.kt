package app.score.companion.core.note

import app.score.companion.core.api.Note
import app.score.companion.core.api.NoteAt
import app.score.companion.core.api.NoteMade
import app.score.companion.core.api.NoteSaved
import app.score.companion.core.forAll
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.one
import app.score.companion.core.talk.Enclosed
import kotlin.random.Random
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private val NOT_REACHED = Told.NotReached(Failure(Why.NO_ANSWER))
private fun refused(code: String) = Told.Refused(code, code)

/** Score as saving sees it: it keeps every text that a note ever had, and takes changes only onto the text that is there now. */
private class MadeUpScore(private val random: Random) : NoteDoor {
    class Kept(var text: NoteText, var etag: String)

    val notes = LinkedHashMap<String, Kept>()
    val older = mutableListOf<String>()
    private val keys = HashMap<String, String>()
    private var n = 0
    /** Of ten asks, so many go wrong. */
    var isBad = 0
    /** What the person or somebody else does while Score is asked. */
    var meanwhile: () -> Unit = {}

    /** All that there ever were. */
    private val paths = HashSet<String>()

    fun put(path: String, text: NoteText) {
        paths += path
        notes[path]?.let { older += it.text.text }
        notes[path] = Kept(text, "e${n++}")
    }

    private fun <T> over(answer: () -> Told<T>): Went<T> {
        meanwhile()
        if (random.nextInt(10) < isBad) when (random.nextInt(4)) {
            0 -> return Went(NOT_REACHED, false)
            1 -> { answer(); meanwhile(); return Went(NOT_REACHED, true) }
            2 -> return Went(NOT_REACHED, true)
            else -> return Went(refused("busy"), true)
        }
        return Went(answer(), true).also { meanwhile() }
    }

    override suspend fun note(path: String): Told<Note> = over {
        val note = notes[path] ?: return@over refused("not_found")
        Told.Good(Note(path, "Plan", etag = note.etag, text = note.text.text, pictures = note.text.pictures.mapIndexed { n, it -> Note.Picture(it.at, n, "", it.picture.type, it.picture.bytes) }))
    }.told

    override suspend fun save(path: String, etag: String, changes: List<Change>): Went<NoteSaved> = over {
        val note = notes[path] ?: return@over refused("not_found")
        if (note.etag != etag) return@over refused("changed")
        assertTrue(changes.isNotEmpty() && changes.flatMap { it.pictures }.all { it.picture.file?.upload != null })
        put(path, note.text.on(changes).let { all -> all.copy(pictures = all.pictures.map { it.copy(picture = it.picture.copy(file = null)) }) })
        Told.Good(NoteSaved(notes.getValue(path).etag))
    }

    override suspend fun make(note: NewNote): Told<NoteMade> = over {
        assertEquals("A copy names the note that its text came from, and only a copy does", "from this phone" in note.title || "again" in note.title, note.from != null)
        assertTrue(note.from == null || note.from in paths)
        Told.Good(NoteMade(keys.getOrPut(note.key) { "${note.title} ${n++}.md".also { put(it, NoteText(note.text)) } }))
    }.told

    override suspend fun move(key: String, path: String, etag: String, to: String): Told<NoteAt> = over {
        val done = keys[key]?.let { it to notes[it] }
        val note = if (done != null) done.second else notes[path]
        if (note == null) return@over refused("not_found")
        if (done == null && note.etag != etag) return@over refused("changed")
        if (done == null) { notes.remove(path); notes[to] = note; paths += to; keys[key] = to }
        Told.Good(NoteAt(done?.first ?: to, note.etag))
    }.told
}

/** The phone: what its page shows, and what lies sealed on it. */
private class Phone(private val random: Random, first: NoteDraft) : Desk {
    override var draft = first
    var page = first.now
    var sealed = Json.encodeToString(NoteDraft.serializer(), first)
    var isWriting = false

    fun type(change: Change) {
        page = page.on(change)
        draft = draft.typed(change)
        sealed = Json.encodeToString(NoteDraft.serializer(), draft)
    }

    /** The app ends, and opens again with what was sealed. */
    fun again() {
        draft = Json.decodeFromString(NoteDraft.serializer(), sealed)
        assertTrue(draft.now.isSame(page))
    }

    fun become(new: NoteDraft) {
        draft = new
        page = new.now
        sealed = Json.encodeToString(NoteDraft.serializer(), draft)
    }

    override suspend fun keep(): Boolean {
        assertTrue("the page says $page, the draft ${draft.now}", draft.now.isSame(page))
        sealed = Json.encodeToString(NoteDraft.serializer(), draft)
        return true
    }

    override fun take(changes: List<Change>): Boolean {
        if (isWriting && random.nextBoolean()) return false
        page = page.on(changes)
        return true
    }

    override fun wasJoined() {}
    override fun wasRead(note: Note) {}
    override suspend fun bring(file: Enclosed, trouble: (Told.Trouble) -> Unit): String? = if (random.nextInt(4) > 0) "up" else null.also { trouble(NOT_REACHED) }
    override suspend fun own(picture: NotePicture): Enclosed? = null
    override fun leftOut(words: String) {}
    override fun nowHidden() {}
}

class SavingTest {
    private fun letters(note: NoteText, random: Random): Change? {
        // Only words that nobody put in here may be taken out.
        val from = random.nextInt(note.text.length + 1)
        val to = (from + random.nextInt(4)).coerceAtMost(note.text.length)
        return Change(from, to, "").takeIf { note.text.substring(from, to).all { it in 'a'..'z' || it == ' ' } }
    }

    /** Never into the middle of another word that is looked for. */
    private fun place(note: NoteText, random: Random): Int {
        var at = random.nextInt(note.text.length + 1)
        while (at > 0 && at < note.text.length && (note.text[at - 1].let { it in 'A'..'Z' || it.isDigit() })) at++
        return at
    }

    @Test
    fun `any order of typing, lost answers, app ends and other writers loses no text`() = forAll(20_000) { random ->
        runBlocking {
            val score = MadeUpScore(random)
            val first = random.one(listOf("", "one\ntwo\n\nthree\n", "a b c\n\n| a | b |\n|---|---|\n| x | y |\n\nend\n\nlast line", "line\r\nother\r\n\r\nend\r\n"))
            score.put("Plan.md", NoteText(first))
            val isNew = random.nextInt(4) == 0
            val phone = Phone(random, if (isNew) NoteDraft("d", title = "Plan") else NoteDraft("d", "Plan.md", etag = score.notes.getValue("Plan.md").etag, base = NoteText(first)))
            val saver = NoteSaver(score, { "key${random.nextLong()}" })
            val mine = mutableListOf<String>()
            val theirs = mutableListOf<String>()
            val taken = mutableSetOf<String>()
            var n = 0
            fun type() {
                val place = place(phone.page, random)
                if (random.nextInt(5) == 0) letters(phone.page, random)?.let(phone::type)
                else if (random.nextInt(8) == 0) phone.type(Change(place, place, "$PICTURE", listOf(Placed(0, NotePicture("", "image/png", 100L + n++, file = Enclosed("f$n", "p", "image/png", 9, true, "k"))))))
                else "P${n++};".let { mine += it; phone.type(Change(place, place, random.one(listOf(it, "$it\n", "\n$it", "\n$it\n")))) }
            }
            fun other() {
                val (path, note) = score.notes.entries.toList().let { it[random.nextInt(it.size)] }
                val lines = note.text.text.split('\n')
                val line = random.nextInt(lines.size)
                if (random.nextInt(3) == 0) {
                    val from = lines.take(line).sumOf { it.length + 1 }
                    taken += Regex("[PS]\\d+;").findAll(lines[line]).map { it.value }
                    score.put(path, note.text.on(Change(from, from + lines[line].length, "")))
                } else {
                    val place = place(note.text, random)
                    "S${n++};".let { theirs += it; score.put(path, note.text.on(Change(place, place, random.one(listOf(it, "$it\n", "\n$it"))))) }
                }
            }
            suspend fun send() {
                when (val ended = saver.send(phone)) {
                    is Ended.Choose -> if (random.nextBoolean()) {
                        // The other text stays in the older versions only.
                        theirs.filterTo(taken) { it in ended.theirs.text && it !in phone.page.text }
                        phone.become(phone.draft.over(ended.theirs.body, ended.theirs.etag))
                    } else phone.become(phone.draft.apart("e${n++}", "Plan, from this phone"))
                    Ended.Gone -> phone.become(phone.draft.apart("g${n++}", "Plan again"))
                    is Ended.Refused -> throw AssertionError(ended.message)
                    else -> {}
                }
            }
            score.meanwhile = { if (random.nextInt(6) == 0) type(); if (random.nextInt(12) == 0) other() }
            repeat(random.nextInt(4, 25)) {
                score.isBad = random.one(listOf(0, 3, 6, 10))
                phone.isWriting = random.nextInt(3) == 0
                when (random.nextInt(10)) {
                    in 0..3 -> type()
                    4, 5 -> other()
                    6 -> phone.again()
                    7 -> if (random.nextInt(4) == 0) phone.draft.path?.let { path -> score.notes.remove(path)?.let { gone -> score.older += gone.text.text; theirs.filterTo(taken) { it in gone.text.text } } }
                    else -> send()
                }
                if (score.notes.isEmpty()) score.put("Other.md", NoteText("x"))
            }
            score.meanwhile = {}
            score.isBad = 0
            phone.isWriting = false
            var rounds = 0
            // The last word of others may not have been read yet.
            phone.draft = phone.draft.copy(etag = "")
            do { send(); assertTrue("never saved: ${phone.draft}", rounds++ < 60) } while (!phone.draft.isSaved)
            assertTrue(score.notes.getValue(phone.draft.path!!).let { it.text.isSame(phone.page) })
            val all = score.notes.values.joinToString("|") { it.text.text }
            for (word in mine + theirs) {
                assertTrue("$word is nowhere", word in all || score.older.any { word in it })
                assertTrue("$word left the notes and nobody took it out: $all", word in all || word in taken)
            }
        }
    }

    @Test
    fun `another name goes behind the text, and the note is found under it`() = runBlocking {
        val random = Random(1)
        val score = MadeUpScore(random)
        score.put("Work/Plan.md", NoteText("one"))
        val phone = Phone(random, NoteDraft("d", "Work/Plan.md", etag = score.notes.getValue("Work/Plan.md").etag, base = NoteText("one"), rename = Rename("k".repeat(16), "Next: plan?")))
        phone.type(Change(3, 3, " two"))
        assertEquals(Ended.Saved, NoteSaver(score).send(phone))
        assertEquals("one two", score.notes.getValue("Work/Next plan.md").text.text)
        assertEquals("Work/Next plan.md", phone.draft.path)
        assertEquals("Untitled", nameFor(" ./# "))
    }
}
