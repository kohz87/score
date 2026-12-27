package app.score.companion.core.note

import app.score.companion.core.api.folderOf
import kotlinx.serialization.Serializable

/**
 * What a new note was asked for with: after a lost answer the same is asked with the same key, so Score makes one.
 * `from`: the note that its text comes from. Score keeps the copy of a hidden one hidden, also when that one is gone. Null: written here.
 */
@Serializable
data class NewNote(val key: String, val folder: String, val title: String, val text: String, val from: String? = null)

@Serializable
data class Rename(val key: String, val title: String)

/** Score takes no longer title. */
const val LONGEST_TITLE = 300

/** The first `most` signs, and never half of an emoji. */
fun String.cutTo(most: Int): String = if (length <= most) this else take(most).let { if (it.last().isHighSurrogate()) it.dropLast(1) else it }

/** A title as Score takes it. `behind`: words that have to stay at its end. */
fun titleOf(words: String, behind: String = ""): String = words.cutTo(LONGEST_TITLE - behind.length) + behind

/** Score's limits for one saving. */
const val MOST_CHANGES = 500
const val MOST_SIGNS = 64_000

/**
 * What was written on a note and Score doesn't have yet: the text it came from, and the changes since. Kept sealed until Score has all of it.
 * `path` null: Score doesn't know this note yet. `etag` empty: the note has to be read before anything can be saved.
 * `sent`: went to Score and wasn't answered; it counts from `base`, and `changes` count from what both make.
 */
@Serializable
data class NoteDraft(
    val id: String, val path: String? = null, val title: String = "", val folder: String = "", val etag: String = "",
    val base: NoteText = NoteText(), val sent: List<Change>? = null, val changes: List<Change> = emptyList(),
    val asked: NewNote? = null, val rename: Rename? = null,
    /** A quick note that nobody pressed Save on yet. */
    val isOpen: Boolean = false,
    /** The note that its first text comes from, when it became one of its own: there are the bytes of its pictures, and Score decides by it who may read the copy. */
    val from: String? = null,
    /** It goes over somebody else's text, which Score is to keep among the older versions. */
    val isOver: Boolean = false,
) {
    /** What Score has when `sent` arrived. */
    val middle: NoteText by lazy { sent?.let(base::on) ?: base }
    val now: NoteText get() = middle.on(changes)
    val isSaved: Boolean get() = path != null && sent == null && changes.isEmpty() && rename == null

    /** The files in the vault that it needs. */
    val files: Set<String> get() = (sent.orEmpty() + changes).flatMap { it.pictures }.plus(base.pictures).mapNotNullTo(mutableSetOf()) { it.picture.file?.id }

    fun typed(change: Change) = copy(changes = changes.then(change, middle))

    /** What was sent didn't arrive. */
    fun unsent(): NoteDraft = if (sent == null) this else copy(sent = null, changes = changes.asReversed().fold(sent) { all, change -> all.then(change, base) })
    fun arrived(etag: String) = copy(etag = etag, base = middle, sent = null, isOver = false)

    /** As much as Score takes at once, on its way; the rest waits behind it. Each picture goes alone. */
    fun sending(): NoteDraft {
        val go = mutableListOf<Change>()
        val rest = mutableListOf<Change>()
        var room = MOST_SIGNS
        for (one in changes.flatMap(::apart)) {
            if (rest.isEmpty() && go.size < MOST_CHANGES) {
                val fits = one.insert.fitting(room)
                if (fits == one.insert.length) { go += one; room -= fits; continue }
                if (fits > 0) {
                    go += Change(one.from, one.to, one.insert.substring(0, fits))
                    rest += Change(one.to, one.to, one.insert.substring(fits))
                    continue
                }
            }
            rest += one
        }
        val more = go.sumOf { it.more }
        return copy(sent = go, changes = rest.map { it.copy(from = it.from + more, to = it.to + more) })
    }

    /** After both changed the same place: mine. */
    fun over(theirs: NoteText, etag: String) = copy(etag = etag, base = theirs, sent = null, changes = changesBetween(theirs, now), isOver = true)
    /** Theirs. */
    fun under(theirs: NoteText, etag: String) = copy(etag = etag, base = theirs, sent = null, changes = emptyList(), isOver = false)

    /** As a note of its own, beside the one that it came from. */
    fun apart(id: String, title: String) = NoteDraft(id, title = title, folder = path?.let(::folderOf) ?: folder, changes = listOf(Change(0, 0, now)), from = path ?: from)

    fun withFile(file: String, upload: String?) = copy(changes = changes.map { change ->
        change.copy(pictures = change.pictures.map { at -> at.picture.file.let { if (it?.id == file) at.copy(picture = at.picture.copy(file = it.copy(upload = upload))) else at } })
    })
}

private fun String.fitting(room: Int): Int = if (length <= room) length else if (room > 0 && this[room - 1].isHighSurrogate()) room - 1 else room

/** The same change as several, of which each brings one picture or none. */
private fun apart(change: Change): List<Change> {
    if (change.pictures.isEmpty()) return listOf(change)
    val parts = mutableListOf<NoteText>()
    var at = 0
    for ((place) in change.pictures) {
        if (place > at) parts += change.words.part(at, place)
        parts += change.words.part(place, place + 1)
        at = place + 1
    }
    if (at < change.insert.length) parts += change.words.part(at, change.insert.length)
    return parts.mapIndexed { n, part -> Change(if (n == 0) change.from else change.to, change.to, part) }
}
