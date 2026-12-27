package app.score.companion.core.api

import app.score.companion.core.net.Ask
import app.score.companion.core.net.Door
import app.score.companion.core.net.Told
import app.score.companion.core.note.Change
import app.score.companion.core.note.Forget
import app.score.companion.core.note.NewNote
import app.score.companion.core.note.NoteDoor
import app.score.companion.core.note.Went
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Notes and memory over Score's door. What a page shows is asked for as one page; what saves goes like a message. */
class NoteCalls(private val door: Door, private val files: Door) : NoteDoor {
    suspend fun all(): Told<Notes> = page("/notes")
    suspend fun search(words: String): Told<FoundNotes> = page("/notes/search", "q" to words.take(200))
    override suspend fun note(path: String): Told<Note> = page("/notes/one", "path" to path)
    suspend fun picture(path: String, etag: String, n: Int): Told<ByteArray> =
        files.fetch(Ask("GET", "$ROOT/notes/picture", query = query("path" to path, "etag" to etag, "n" to "$n"), wantsFile = true, mostBytes = LARGEST))

    override suspend fun save(path: String, etag: String, changes: List<Change>): Went<NoteSaved> {
        val ask = Ask("POST", "$ROOT/notes/save", scoreJson.encodeToString(SaveNote.serializer(), SaveNote(path, etag, changes)))
        val told = door.ask(ask) { scoreJson.decodeFromString<NoteSaved>(it) }
        return Went(told, ask.mayHaveArrived)
    }

    override suspend fun make(note: NewNote): Told<NoteMade> {
        val fields = arrayOf("key" to note.key, "folder" to note.folder, "title" to note.title, "text" to note.text)
        val all = note.from?.let { arrayOf(*fields, "from" to it) } ?: fields
        return door.ask(Ask("POST", "$ROOT/notes", jsonOf(*all))) { scoreJson.decodeFromString<NoteMade>(it) }
    }
    override suspend fun move(key: String, path: String, etag: String, to: String): Told<NoteAt> = send("/notes/move", "key" to key, "path" to path, "etag" to etag, "to" to to)
    suspend fun tag(path: String, add: List<String>, remove: List<String>): Told<NoteTagged> = door.ask(
        Ask("POST", "$ROOT/notes/tag", JsonObject(mapOf("path" to JsonPrimitive(path), "add" to words(add), "remove" to words(remove))).toString()),
    ) { scoreJson.decodeFromString(it) }

    suspend fun delete(key: String, path: String, etag: String): Told<NoteDeleted> = send("/notes/delete", "key" to key, "path" to path, "etag" to etag)
    suspend fun deleted(): Told<DeletedNotes> = page("/notes/deleted")
    suspend fun bringBack(key: String, path: String, commit: String): Told<NoteAt> = send("/notes/bring-back", "key" to key, "path" to path, "commit" to commit)
    suspend fun versions(path: String): Told<NoteVersions> = page("/notes/versions", "path" to path)
    suspend fun version(path: String, commit: String): Told<NoteVersion> = page("/notes/version", "path" to path, "commit" to commit)
    suspend fun restore(key: String, path: String, etag: String, commit: String): Told<NoteSaved> = send("/notes/restore", "key" to key, "path" to path, "etag" to etag, "commit" to commit)

    suspend fun memory(agentId: String): Told<Memory> = page("/memory/${ScoreApi.segment(agentId)}")
    suspend fun correct(agentId: String, key: String, fact: Memory.Fact, text: String): Told<NoteSaved> =
        send("/memory/${ScoreApi.segment(agentId)}/correct", "key" to key, "path" to fact.path, "line" to fact.line, "etag" to fact.etag, "text" to text)
    suspend fun forget(one: Forget): Told<Unit> =
        door.ask(Ask("POST", "$ROOT/memory/${ScoreApi.segment(one.agentId)}/forget", jsonOf("key" to one.key, "path" to one.path, "line" to one.line))) { }

    private suspend inline fun <reified T> page(path: String, vararg asks: Pair<String, String>): Told<T> =
        door.ask(Ask("GET", ROOT + path, query = query(*asks), isOfOnePage = true)) { scoreJson.decodeFromString<T>(it) }

    private suspend inline fun <reified T> send(path: String, vararg fields: Pair<String, String>): Told<T> =
        door.ask(Ask("POST", ROOT + path, jsonOf(*fields))) { scoreJson.decodeFromString<T>(it) }

    private companion object {
        const val ROOT = ScoreApi.ROOT
        const val LARGEST = 9L * 1024 * 1024
        fun words(all: List<String>): JsonElement = JsonArray(all.map(::JsonPrimitive))
        fun jsonOf(vararg fields: Pair<String, String>) = JsonObject(fields.associate { (name, value) -> name to JsonPrimitive(value) }).toString()
        fun query(vararg asks: Pair<String, String>): String? = asks.ifEmpty { null }?.joinToString("&") { (name, value) -> "$name=${ScoreApi.segment(value)}" }
    }
}
