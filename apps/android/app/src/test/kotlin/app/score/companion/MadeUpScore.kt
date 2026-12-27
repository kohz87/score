package app.score.companion

import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import java.net.URLDecoder
import java.security.MessageDigest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okio.Buffer

/** A Score that keeps notes in memory and answers as packages/contract/src/phone-notes.ts has it. It is as strict as that: what it wouldn't take ends the test. */
class MadeUpScore {
    class Picture(val alt: String, val type: String, val bytes: ByteArray)
    data class Version(val commit: String, val by: String, val words: String, val text: String)
    inner class Kept(
        text: String, val title: String? = null, val tags: MutableList<String> = mutableListOf(), var changed: String = AT, val hidden: Boolean = false, var readOnly: String? = null, val properties: Int = 0,
        val linkedFrom: List<Pair<String, String>> = emptyList(), val pictures: MutableMap<Int, Picture> = sortedMapOf(), val titleFrom: String = if (title == null) "name" else "heading", val mainAgentReads: Boolean = !hidden,
    ) {
        var text = text
            private set
        var etag = fresh()
            private set
        val versions = mutableListOf(Version(commit(), "you", "Made", text))

        fun put(new: String, by: String = "somebody") { text = new; etag = fresh(); versions.add(0, Version(commit(), by, "Changed", new)) }
        fun tagged() { etag = fresh() }

        /** As the text stands, with `(picture)` for each. */
        val told get() = buildString { text.forEachIndexed { n, sign -> append(if (n in pictures) "(picture)" else sign) } }
    }
    data class Fact(val path: String, val line: String, val text: String, val from: String)

    val notes = linkedMapOf<String, Kept>()
    val files = mutableListOf<String>()
    /** For each note that was made here: the one that its text came from. */
    val froms = mutableMapOf<String, String?>()
    val folders = sortedSetOf("Inbox", "Projects", "Home")
    val memory = linkedMapOf<String, MutableList<Fact>>()
    var kept = "score"
    var git = "no"
    var memoryState = "ready"
    val deleted = linkedMapOf<String, Pair<String, Kept>>()
    private val brought = mutableMapOf<String, Picture>()
    /** Each key counts once; the second time it has the first answer. */
    private val answered = mutableMapOf<String, Attempt>()
    private var lastEtag = 0
    private fun fresh() = "e${++lastEtag}"
    private var lastCommit = 0xa000000
    private fun commit() = (++lastCommit).toString(16)

    fun note(path: String) = notes.getValue(path)
    private fun titleOf(path: String) = notes.getValue(path).title ?: path.substringAfterLast('/').removeSuffix(".md")

    /** Null: it isn't about notes. */
    fun answer(ask: Ask): Attempt? {
        val path = ask.path.removePrefix("/app/v1")
        val query = ask.query.orEmpty().split('&').filter { '=' in it }.associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
        val body = ask.json?.let { Json.parseToJsonElement(it).jsonObject }.orEmpty()
        fun words(name: String) = body.getValue(name).jsonPrimitive.content
        fun once(what: () -> Attempt) = answered.getOrPut(words("key").also { check(Regex("[A-Za-z0-9_-]{16,64}").matches(it)) { "key" } }, what)
        return when {
            path == "/files" -> {
                val bytes = Buffer().also { ask.file!!.writeTo(it) }.readByteArray()
                val id = java.util.UUID.nameUUIDFromBytes(bytes + (brought.size).toByte()).toString()
                brought[id] = Picture("", query.getValue("type"), bytes)
                ok("id" to id.json, "name" to query.getValue("name").json, "size" to JsonPrimitive(bytes.size))
            }
            path == "/notes" && ask.method == "GET" -> list()
            path == "/notes" -> once { make(words("folder"), words("title"), words("text"), body["from"]?.jsonPrimitive?.content) }
            path == "/notes/search" -> search(query.getValue("q"))
            path == "/notes/one" -> notes[query["path"]]?.let { ok(*noteOf(query.getValue("path"), it)) } ?: gone()
            path == "/notes/picture" -> query.getValue("path").let(notes::get)?.takeIf { it.etag == query["etag"] }?.pictures?.values?.toList()?.getOrNull(query.getValue("n").toInt())?.let { Attempt.Answer(200, false, "", it.bytes) } ?: gone()
            path == "/notes/save" -> save(words("path"), words("etag"), body.getValue("changes").jsonArray)
            path == "/notes/move" -> once {
                val (from, to) = words("path") to words("to")
                val note = notes[from]
                if (note == null) gone() else if (to in notes) refused(409, "exists", "There is a note with this name already.") else { notes.remove(from); notes[to] = note; ok("path" to to.json, "etag" to note.etag.json, "nowHidden" to JsonPrimitive(false)) }
            }
            path == "/notes/tag" -> notes[words("path")]?.let { note ->
                note.tags += body.getValue("add").jsonArray.map { it.jsonPrimitive.content }
                note.tags -= body.getValue("remove").jsonArray.map { it.jsonPrimitive.content }.toSet()
                note.tagged()
                ok("etag" to note.etag.json, "tags" to JsonArray(note.tags.map { it.json }))
            } ?: gone()
            path == "/notes/delete" -> once { val at = words("path"); notes.remove(at)?.let { note -> commit().let { deleted[it] = at to note; ok("commit" to it.json) } } ?: gone() }
            path == "/notes/deleted" -> ok("items" to JsonArray(deleted.map { (commit, one) -> obj("path" to one.first.json, "title" to (one.second.title ?: one.first.substringAfterLast('/').removeSuffix(".md")).json, "at" to AT.json, "commit" to commit.json) }))
            path == "/notes/bring-back" -> once { deleted.remove(words("commit"))?.let { (at, note) -> notes[at] = note; ok("path" to at.json, "etag" to note.etag.json, "nowHidden" to JsonPrimitive(false)) } ?: gone() }
            path == "/notes/versions" -> ok("items" to JsonArray(note(query.getValue("path")).versions.map { obj("commit" to it.commit.json, "at" to AT.json, "by" to it.by.json, "words" to it.words.json) }))
            path == "/notes/version" -> ok("text" to note(query.getValue("path")).versions.first { it.commit == query["commit"] }.text.json)
            path == "/notes/restore" -> once { note(words("path")).let { note -> note.put(note.versions.first { it.commit == words("commit") }.text, "you"); ok("etag" to note.etag.json, "nowHidden" to JsonPrimitive(false)) } }
            path.startsWith("/memory/") -> remembered(path.removePrefix("/memory/"), body, ::once)
            else -> null
        }
    }

    private fun list() = ok(
        "folders" to JsonArray((folders + notes.keys.map { it.substringBeforeLast('/', "") }.filter(String::isNotEmpty)).toSortedSet().map { it.json }),
        "notes" to JsonArray(notes.entries.sortedByDescending { it.value.changed }.map { (path, one) -> obj("path" to path.json, "title" to titleOf(path).json, "changed" to one.changed.json, "tags" to JsonArray(one.tags.map { it.json }), "hidden" to JsonPrimitive(one.hidden)) }),
        "tags" to JsonArray(notes.values.flatMap { it.tags }.groupingBy { it }.eachCount().toList().sortedByDescending { it.second }.map { (tag, n) -> obj("tag" to tag.json, "count" to JsonPrimitive(n)) }),
        "memory" to JsonArray(memory.map { (id, all) -> obj("agentId" to id.json, "count" to JsonPrimitive(all.size)) }), "more" to JsonPrimitive(false),
        "files" to JsonArray(files.map { obj("path" to it.json, "changed" to AT.json) }),
    )

    /** Of a note that is hidden, or gone, the copy is hidden too. */
    private fun make(folder: String, title: String, text: String, from: String?): Attempt {
        check(title.length <= 300 && text.length <= 64_000) { "too long" }
        val name = (if (folder.isEmpty()) "" else "$folder/") + title.ifBlank { "Untitled" }
        val path = generateSequence(1) { it + 1 }.map { if (it == 1) "$name.md" else "$name $it.md" }.first { it !in notes }
        notes[path] = Kept(text, hidden = from != null && notes[from]?.hidden != false)
        froms[path] = from
        return ok("id" to path.json, "nowHidden" to JsonPrimitive(note(path).hidden))
    }

    private fun search(asked: String): Attempt {
        val found = notes.filter { (path, one) -> if (asked.startsWith("#")) one.tags.any { "#$it".startsWith(asked) } else asked.lowercase() in (titleOf(path) + "\n" + one.text).lowercase() }
        return ok("count" to JsonPrimitive(found.size), "items" to JsonArray(found.map { (path, one) ->
            val line = one.text.lines().find { asked.lowercase() in it.lowercase() }
            val at = line?.lowercase()?.indexOf(asked.lowercase()) ?: 0
            val bits = if (line == null) emptyList() else listOf(line.take(at) to false, line.substring(at, at + asked.length) to true, line.drop(at + asked.length) to false).filter { it.first.isNotEmpty() }
            obj("path" to path.json, "title" to titleOf(path).json, "changed" to one.changed.json, "line" to JsonArray(bits.map { obj("text" to it.first.json, "hit" to JsonPrimitive(it.second)) }))
        }))
    }

    private fun noteOf(path: String, one: Kept) = arrayOf(
        "path" to path.json, "title" to titleOf(path).json, "titleFrom" to one.titleFrom.json, "etag" to one.etag.json, "text" to one.text.json,
        "pictures" to JsonArray(one.pictures.entries.mapIndexed { n, (at, it) -> obj("at" to JsonPrimitive(at), "n" to JsonPrimitive(n), "alt" to it.alt.json, "type" to it.type.json, "bytes" to JsonPrimitive(it.bytes.size)) }),
        "properties" to JsonPrimitive(one.properties), "tags" to JsonArray(one.tags.map { it.json }),
        "links" to JsonArray(Regex("\\[\\[([^\\]|]+)").findAll(one.text).map { it.groupValues[1] }.distinct().toList().map { target -> obj("target" to target.json, "path" to (notes.keys.find { it.endsWith("/$target.md") || it == "$target.md" }?.json ?: JsonNull)) }),
        "linkedFrom" to JsonArray(one.linkedFrom.map { (from, line) -> obj("path" to from.json, "title" to titleOf(from).json, "line" to line.json, "changed" to note(from).changed.json) }),
        "readOnly" to (one.readOnly?.json ?: JsonNull), "hidden" to JsonPrimitive(one.hidden), "mainAgentReads" to JsonPrimitive(one.mainAgentReads),
    )

    /** How often it saved something. */
    var saves = 0
        private set

    private fun save(path: String, etag: String, changes: JsonArray): Attempt {
        val note = notes[path] ?: return gone()
        if (note.etag != etag) return refused(409, "changed", "This note was changed meanwhile.")
        check(changes.size in 1..500) { "changes" }
        var last = 0
        var text = note.text
        var moved = 0
        for (one in changes.map { it.jsonObject }) {
            val (from, to) = one.getValue("from").jsonPrimitive.int to one.getValue("to").jsonPrimitive.int
            val insert = one.getValue("insert").jsonPrimitive.content
            check(from in last..to && to <= note.text.length) { "a change over another one, or behind the end" }
            last = to
            val more = insert.length - (to - from)
            val now = note.pictures.entries.filterNot { it.key in from + moved until to + moved }.associate { (at, picture) -> (if (at >= to + moved) at + more else at) to picture }
            note.pictures.clear()
            note.pictures += now
            one["picture"]?.let { note.pictures[from + moved + insert.indexOf(SIGN)] = brought[it.jsonPrimitive.content] ?: return refused(400, "bad_file", "This file isn’t there any more.") }
            text = text.replaceRange(from + moved, to + moved, insert)
            moved += more
        }
        saves += 1
        note.put(text, "you")
        return ok("etag" to note.etag.json, "history" to "committed".json)
    }

    private fun remembered(rest: String, body: Map<String, JsonElement>, once: (() -> Attempt) -> Attempt): Attempt {
        val facts = memory[rest.substringBefore('/')] ?: return gone()
        fun find() = facts.indexOfFirst { it.line == body.getValue("line").jsonPrimitive.content }
        return when (rest.substringAfter('/', "")) {
            "" -> ok("state" to memoryState.json, "kept" to kept.json, "git" to git.json, "facts" to JsonArray(facts.map { obj("path" to it.path.json, "line" to it.line.json, "text" to it.text.json, "etag" to "m".json, "from" to obj("words" to it.from.json, "at" to AT.json, "chatId" to JsonNull)) }))
            "correct" -> once { find().let { n -> val new = body.getValue("text").jsonPrimitive.content; facts[n] = facts[n].copy(text = new, line = lineOf(new)) }; ok("etag" to "m".json) }
            else -> once { find().let { at -> if (at >= 0) facts[at].let { gone -> facts.removeAll { it.path == gone.path && it.line == gone.line } } }; Attempt.Answer(204, false, "") }
        }
    }

    fun fact(agentId: String, text: String, from: String) { memory.getOrPut(agentId, ::mutableListOf) += Fact("Memory/$agentId/2026-12.md", lineOf(text), text, from) }
    private fun lineOf(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).take(8).joinToString("") { "%02x".format(it) }

    companion object {
        const val AT = "2026-12-25T17:10:00Z"
        val SIGN = 0xFFFC.toChar()
        private val String.json get() = JsonPrimitive(this)
        private fun obj(vararg all: Pair<String, JsonElement>) = JsonObject(mapOf(*all))
        private fun ok(vararg all: Pair<String, JsonElement>): Attempt = Attempt.Answer(200, true, obj(*all).toString())
        fun refused(status: Int, code: String, message: String): Attempt = Attempt.Answer(status, true, obj("error" to obj("code" to code.json, "message" to message.json)).toString())
        private fun gone() = refused(404, "not_found", "This note isn’t there any more.")
    }
}
