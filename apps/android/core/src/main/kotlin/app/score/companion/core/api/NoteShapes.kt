package app.score.companion.core.api

import app.score.companion.core.note.Change
import app.score.companion.core.note.NotePicture
import app.score.companion.core.note.NoteText
import app.score.companion.core.note.PICTURE
import app.score.companion.core.note.Placed
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

// Knowledge: notes, and what agents remember (decision 238). The other side is `packages/contract/src/phone-notes.ts`.

private fun path(text: String) = require(text.length in 1..1024) { "path" }
private fun etag(text: String) = require(text.length in 1..64) { "etag" }
private const val MOST_NOTES = 3_000
private const val LONGEST_NOTE = 256_000

/** "a/b/Note.md": its name, and the folder it is in ("" at the top). */
fun nameOf(path: String): String = path.substringAfterLast('/').replace(Regex("\\.md$", RegexOption.IGNORE_CASE), "")
fun folderOf(path: String): String = path.substringBeforeLast('/', "")

@Serializable
class Notes(
    val folders: List<String>, val notes: List<Row>, val tags: List<Tag> = emptyList(), val memory: List<Memory> = emptyList(), val more: Boolean = false, val files: List<File> = emptyList(),
) {
    init { most(folders, MOST); most(notes, MOST_NOTES); most(tags, 50_000); most(memory, MOST); most(files, MOST_NOTES); folders.forEach(::path) }

    /** `hidden`: no agent can read it. */
    @Serializable
    class Row(val path: String, val title: String, val changed: String, val tags: List<String> = emptyList(), val hidden: Boolean = false) {
        init { path(path) }
        @Transient
        val at: Instant = instant(changed)
    }

    @Serializable
    class Tag(val tag: String, val count: Int) { init { count(count) } }
    @Serializable
    class Memory(val agentId: String, val count: Int) { init { id(agentId); count(count) } }

    /** A PDF or another file beside the notes: it opens on the web. */
    @Serializable
    class File(val path: String, val changed: String) { init { path(path); instant(changed) } }
}

@Serializable
class FoundNotes(val items: List<Item>, val count: Int) {
    init { most(items, 50); count(count) }

    @Serializable
    class Item(val path: String, val title: String, val line: List<Bit> = emptyList(), val changed: String) {
        init { path(path) }
        @Transient
        val at: Instant = instant(changed)
    }

    /** `hit`: this was looked for. */
    @Serializable
    class Bit(val text: String, val hit: Boolean = false)
}

/** One note without its properties; every place counts the UTF-16 units of `text`, where a picture is one sign. */
@Serializable
class Note(
    val path: String, val title: String, val titleFrom: String = "name", val etag: String, val text: String, val pictures: List<Picture> = emptyList(),
    val properties: Int = 0, val tags: List<String> = emptyList(), val links: List<Link> = emptyList(), val linkedFrom: List<From> = emptyList(),
    /** Null: it can be changed. Else why not: "long" ("text" is only its beginning), "coding", "memory". */
    val readOnly: String? = null, val hidden: Boolean = false, val mainAgentReads: Boolean = false,
) {
    init {
        path(path); etag(etag); count(properties)
        require(text.length <= LONGEST_NOTE) { "text" }
        require(pictures.all { it.at in text.indices && text[it.at] == PICTURE } && pictures.zipWithNext().all { (a, b) -> a.at < b.at }) { "pictures" }
    }

    @Transient
    val body = NoteText(text, pictures.map { Placed(it.at, NotePicture(it.alt, it.type, it.bytes, it.n)) })

    @Serializable
    class Picture(val at: Int, val n: Int, val alt: String = "", val type: String = "", val bytes: Long = 0) { init { count(n); require(bytes >= 0) { "bytes" } } }

    /** `path` null: there is no such note. */
    @Serializable
    class Link(val target: String, val path: String?) { init { path?.let(::path) } }

    @Serializable
    class From(val path: String, val title: String, val line: String = "", val changed: String) {
        init { path(path) }
        @Transient
        val at: Instant = instant(changed)
    }
}

/** `id`: its path. `nowHidden`, here and below: agents could read this text before and can't now. Score always says it where a note comes, goes elsewhere or goes back. */
@Serializable
class NoteMade(val id: String, val nowHidden: Boolean = false) { init { path(id) } }
@Serializable
class NoteSaved(val etag: String, val history: String? = null, val nowHidden: Boolean = false) {
    init { etag(etag) }

    /** False: it is saved, and Score couldn't keep the version beside the older ones. Null: Score doesn't say. */
    val isKept: Boolean? get() = history?.let { it == "committed" || it == "unchanged" }
}
@Serializable
class NoteTagged(val etag: String, val tags: List<String>) { init { etag(etag) } }
@Serializable
class NoteAt(val path: String, val etag: String, val nowHidden: Boolean = false) { init { path(path); etag(etag) } }

@Serializable
class NoteDeleted(val commit: String)

@Serializable
class DeletedNotes(val items: List<Item>) {
    init { most(items, 50) }

    @Serializable
    class Item(val path: String, val title: String, val at: String, val commit: String) {
        init { path(path) }
        @Transient
        val gone: Instant = instant(at)
    }
}

@Serializable
class NoteVersions(val items: List<Item>) {
    init { most(items, 100) }

    /** `by`: who; `words`: what was done. */
    @Serializable
    class Item(val commit: String, val at: String, val by: String = "", val words: String = "") {
        @Transient
        val made: Instant = instant(at)
    }
}

@Serializable
class NoteVersion(val text: String) { init { require(text.length <= LONGEST_NOTE) { "text" } } }

/** What one agent remembers. `kept`: "score", "program" (its coding program keeps more for itself) or "outside" (Hermes keeps it: only read here). */
@Serializable
class Memory(val state: String, val kept: String, val facts: List<Fact> = emptyList(), val git: String = "maybe") {
    init { most(facts, 1_000) }
    val isAway: Boolean get() = state != "ready"
    val canChange: Boolean get() = kept == "score" || kept == "program"

    /** `line`: which one it is; the same words in a note have the same one. */
    @Serializable
    data class Fact(val path: String, val line: String, val text: String, val etag: String, val from: Learned) {
        init { path(path); etag(etag); require(line.length in 1..64) { "line" } }
    }

    @Serializable
    data class Learned(val words: String, val at: String, val chatId: String? = null) { init { chatId?.let(::id); instant(at) } }
}

/** `picture`: Score's id for the file that goes where `insert` has its one picture sign. */
@Serializable
internal class SaveNote(val path: String, val etag: String, val changes: List<One>) {
    @Serializable
    class One(val from: Int, val to: Int, val insert: String, val picture: String? = null)
    constructor(path: String, etag: String, all: Iterable<Change>) : this(path, etag, all.map { One(it.from, it.to, it.insert, it.pictures.firstOrNull()?.picture?.file?.upload) })
}
