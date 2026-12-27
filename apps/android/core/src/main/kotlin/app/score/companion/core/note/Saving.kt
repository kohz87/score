package app.score.companion.core.note

import app.score.companion.core.api.Note
import app.score.companion.core.api.NoteAt
import app.score.companion.core.api.NoteMade
import app.score.companion.core.api.NoteSaved
import app.score.companion.core.api.folderOf
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Enclosed
import java.util.UUID

/** An answer, and whether what was asked may have reached Score all the same. */
class Went<out T>(val told: Told<T>, val mayHaveArrived: Boolean)

/** What saving needs of Score. */
interface NoteDoor {
    suspend fun note(path: String): Told<Note>
    suspend fun save(path: String, etag: String, changes: List<Change>): Went<NoteSaved>
    /** The same key again makes no second one. */
    suspend fun make(note: NewNote): Told<NoteMade>
    suspend fun move(key: String, path: String, etag: String, to: String): Told<NoteAt>
}

/** Where one note lies while it is written. All of it happens on one thread; only the asking waits. */
interface Desk {
    var draft: NoteDraft

    /** Seals the draft on the phone. False: the phone can't store it now. */
    suspend fun keep(): Boolean

    /** These came from elsewhere and count from what the page shows. False: not now, for a word is being written there; nothing was changed then. */
    fun take(changes: List<Change>): Boolean

    /** Somebody else changed this note too, and both are in it now. */
    fun wasJoined()

    /** Score's own words about the note were read. */
    fun wasRead(note: Note)

    /** The file is with Score; null: it couldn't be brought, `trouble` says why. */
    suspend fun bring(file: Enclosed, trouble: (Told.Trouble) -> Unit): String?

    /** The bytes of a picture that Score's text doesn't have any more, as a file of this phone. Null: they are gone. */
    suspend fun own(picture: NotePicture): Enclosed?

    /** Something isn't there as the person would think: a picture was taken out of the text, or a version isn't kept. */
    fun leftOut(words: String)

    /** Score closed the note to agents with this. */
    fun nowHidden()
}

sealed interface Ended {
    data object Saved : Ended
    /** Another try may do it. Null: a word was being written, or it goes on right away. */
    class Later(val trouble: Told.Trouble?) : Ended
    /** Both changed the same place: the person chooses. */
    class Choose(val theirs: Note) : Ended
    /** It was deleted or moved. */
    data object Gone : Ended
    /** The same again would be refused again. */
    class Refused(val message: String) : Ended
}

/**
 * Brings what was written to Score. It saves only onto the text that it knows (by its etag), so nobody's words are written over; and it lets go of a letter only
 * when Score said that it has it. After a lost answer the note is read, and its text says whether the changes arrived.
 */
class NoteSaver(private val door: NoteDoor, private val fresh: () -> String = { UUID.randomUUID().toString() }) {
    suspend fun send(desk: Desk): Ended {
        repeat(MOST_ROUNDS) { round(desk)?.let { return it } }
        return Ended.Later(null)
    }

    /** One step nearer. Null: go on. */
    private suspend fun round(desk: Desk): Ended? {
        val draft = desk.draft
        return when {
            draft.path == null -> make(desk)
            draft.sent != null || draft.etag.isEmpty() -> read(desk)
            draft.changes.isNotEmpty() -> bringOne(desk) ?: if (desk.draft.changes.isEmpty()) null else save(desk)
            draft.rename != null -> move(desk, draft.path, draft.rename)
            else -> Ended.Saved
        }
    }

    private suspend fun make(desk: Desk): Ended? {
        val draft = desk.draft
        val asked = draft.asked ?: NewNote(fresh(), draft.folder, titleOf(draft.title), draft.now.withoutPictures().cutTo(MOST_SIGNS), draft.from)
        desk.draft = draft.copy(asked = asked)
        desk.keep()
        return when (val told = door.make(asked)) {
            is Told.Good -> {
                val now = desk.draft.now
                val base = NoteText(asked.text)
                val title = titleOf(desk.draft.title)
                desk.draft = desk.draft.copy(path = told.value.id, asked = null, base = base, changes = changesBetween(base, now), rename = if (title == asked.title) null else Rename(fresh(), title))
                desk.keep()
                if (told.value.nowHidden) desk.nowHidden()
                null
            }
            is Told.Refused -> if (told.code in PASSING) Ended.Later(told) else Ended.Refused(told.message).also { desk.draft = desk.draft.copy(asked = null) }
            is Told.Trouble -> Ended.Later(told)
        }
    }

    /** The next picture that Score doesn't have yet. Null: nothing is in the way of saving. */
    private suspend fun bringOne(desk: Desk): Ended? {
        while (true) {
            val picture = desk.draft.sending().sent!!.flatMap { it.pictures }.map { it.picture }.find { it.file?.upload == null } ?: return null
            val file = picture.file ?: desk.own(picture)
            if (file == null) {
                if (!leaveOut(desk) { it == picture }) return Ended.Later(null)
                desk.leftOut("A picture can’t be brought back from here. It is in the older versions of this note.")
                continue
            }
            if (picture.file == null) {
                desk.draft = desk.draft.let { all -> all.copy(changes = all.changes.map { change -> change.copy(pictures = change.pictures.map { if (it.picture == picture) it.copy(picture = picture.copy(file = file)) else it }) }) }
                desk.keep()
            }
            var trouble: Told.Trouble? = null
            val upload = desk.bring(file) { trouble = it }
            if (upload != null) {
                desk.draft = desk.draft.withFile(file.id, upload)
                desk.keep()
                continue
            }
            val refused = (trouble as? Told.Refused)?.takeIf { it.code !in PASSING } ?: return Ended.Later(trouble)
            if (!leaveOut(desk) { it.file?.id == file.id }) return Ended.Later(null)
            desk.leftOut(refused.message)
        }
    }

    /** Only the pictures go; the words around them stay. */
    private suspend fun leaveOut(desk: Desk, which: (NotePicture) -> Boolean): Boolean {
        // Those that Score already has in this note stay there.
        val draft = desk.draft
        val gone = draft.now.pictures.filter { which(it.picture) && !isAtScore(draft, it.at) }.map { Change(it.at, it.at + 1, "") }
        if (!desk.take(gone)) return false
        desk.draft = gone.asReversed().fold(desk.draft, NoteDraft::typed)
        desk.keep()
        return true
    }

    /** Whether the sign at `at` of the text now comes from Score's text. */
    private fun isAtScore(draft: NoteDraft, at: Int): Boolean {
        var moved = 0
        for (one in draft.changes) {
            val start = one.from + moved
            if (at < start) return true
            if (at < start + one.insert.length) return false
            moved += one.more
        }
        return true
    }

    private suspend fun save(desk: Desk): Ended? {
        desk.draft = desk.draft.sending()
        // Written down first: an app that ends here must know that these may have arrived.
        desk.keep()
        val (path, etag, sent) = desk.draft.let { Triple(it.path!!, it.etag, it.sent!!) }
        val went = door.save(path, etag, sent)
        return when (val told = went.told) {
            is Told.Good -> {
                // Score numbers its pictures anew, so after a new or a lost one the note is read again.
                val hasMoved = sent.any { one -> one.pictures.isNotEmpty() || desk.draft.base.pictures.any { it.at in one.from until one.to } }
                val isLost = desk.draft.isOver && told.value.isKept == false
                desk.draft = desk.draft.arrived(if (hasMoved) "" else told.value.etag)
                desk.keep()
                if (isLost) desk.leftOut("Yours is saved. Score couldn’t keep the other text in Older versions.")
                null
            }
            is Told.Refused -> when (told.code) {
                in PASSING -> Ended.Later(told)
                "changed" -> { desk.draft = desk.draft.unsent(); read(desk) }
                // The note, or a picture's file that no note took in time. Reading says which.
                "not_found" -> { desk.draft = desk.draft.unsent(); desk.keep(); read(desk) ?: if (sent.any { it.pictures.isNotEmpty() }) refused(desk, told, sent) else null }
                else -> refused(desk, told, sent)
            }
            is Told.Trouble -> {
                if (!went.mayHaveArrived) { desk.draft = desk.draft.unsent(); desk.keep() }
                Ended.Later(told)
            }
        }
    }

    private suspend fun refused(desk: Desk, told: Told.Refused, sent: List<Change>): Ended? {
        desk.draft = desk.draft.unsent()
        // Score forgets a file that no note takes for a while: then it has to come again, once.
        val files = sent.flatMap { it.pictures }.mapNotNull { it.picture.file }.filter { it.upload != null }
        val again = files.filter { renewed.add(it.id) }
        again.forEach { desk.draft = desk.draft.withFile(it.id, null) }
        desk.keep()
        if (again.isNotEmpty()) return null
        if (files.isEmpty() || told.code in OF_WORDS) return Ended.Refused(told.message)
        // It came whole twice, so it is the picture that Score doesn't take. The words go without it.
        val ids = files.map { it.id }
        if (!leaveOut(desk) { it.file?.id in ids }) return Ended.Later(null)
        desk.leftOut("Score didn’t take a picture: ${told.message}")
        return null
    }

    private val renewed = HashSet<String>()

    /** Reads the note, and brings together what it says and what was written here. */
    suspend fun read(desk: Desk): Ended? {
        val path = desk.draft.path ?: return null
        val note = when (val told = door.note(path)) {
            is Told.Good -> told.value
            is Told.Refused -> return if (told.code == "not_found") Ended.Gone else Ended.Later(told)
            is Told.Trouble -> return Ended.Later(told)
        }
        val draft = desk.draft
        val theirs = note.body.knowing(draft.now)
        // Whether what was sent arrived: then it changes nothing any more in what Score has now.
        val hasArrived = draft.sent != null && (theirs.isSame(draft.middle) || joined(draft.base, draft.middle, theirs)?.isSame(theirs) == true)
        val before = if (hasArrived) draft.middle else draft.base
        val now = draft.now
        // Before anything is brought together: of a long note Score sends only the beginning.
        if (note.readOnly != null && !now.isSame(before)) return Ended.Refused("This note can’t be changed on the phone any more.")
        val all = joined(before, now, theirs) ?: return Ended.Choose(note)
        val news = wordsBetween(now, all)
        if (news.isNotEmpty() && !desk.take(news)) return Ended.Later(null)
        val isTwo = news.isNotEmpty() && !all.isSame(theirs)
        desk.draft = draft.copy(etag = note.etag, base = theirs, sent = null, changes = changesBetween(theirs, all))
        desk.wasRead(note)
        desk.keep()
        if (isTwo) desk.wasJoined()
        return null
    }

    private suspend fun move(desk: Desk, path: String, rename: Rename): Ended? {
        val to = listOf(folderOf(path), nameFor(rename.title) + ".md").filter { it.isNotEmpty() }.joinToString("/")
        if (to == path) { desk.draft = desk.draft.copy(rename = null); return null }
        fun done() { if (desk.draft.rename?.key == rename.key) desk.draft = desk.draft.copy(rename = null) }
        return when (val told = door.move(rename.key, path, desk.draft.etag, to)) {
            is Told.Good -> { desk.draft = desk.draft.copy(path = told.value.path, etag = told.value.etag); done(); desk.keep(); if (told.value.nowHidden) desk.nowHidden(); null }
            is Told.Refused -> when (told.code) {
                in PASSING -> Ended.Later(told)
                "changed" -> { desk.draft = desk.draft.copy(etag = "", rename = desk.draft.rename?.copy(key = fresh())); null }
                "not_found" -> Ended.Gone
                "exists" -> Ended.Refused("There is a note with this name already. Give it another one.")
                else -> Ended.Refused(told.message)
            }
            is Told.Trouble -> Ended.Later(told)
        }
    }

    private companion object {
        const val MOST_ROUNDS = 40
        /** Refused for what was written or for the note, whatever pictures come along. */
        val OF_WORDS = setOf("read_only", "not_possible")
        /** The next try may do it: Knowledge can be turned on again, and until then the words wait here. */
        val PASSING = app.score.companion.core.talk.PASSING + setOf("knowledge_off", "closing")
    }
}

/** A title as the name of a file: without the signs that a path or a link would read as its own. */
fun nameFor(title: String): String = title.replace(Regex("[\\\\/:*?\"<>|#^\\[\\]\\p{Cntrl}]+"), " ").replace(Regex("\\s+"), " ").trim().trimStart('.').cutTo(120).trim().ifEmpty { "Untitled" }

private fun NoteText.withoutPictures(): String = if (pictures.isEmpty()) text else on(pictures.map { Change(it.at, it.at + 1, "") }).text
