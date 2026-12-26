package app.score.companion.core.api

import app.score.companion.core.net.Ask
import app.score.companion.core.net.Door
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.Told
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The part of docs/APP-API.md that the app uses. Later parts add their routes here: approvals and notices (A3), tasks (A4). Files have a
 * door of their own, so that a large one holds up nothing else.
 */
class ScoreApi(private val door: Door, private val files: Door = door) {
    suspend fun hello(): Told<Hello> = when (val told = get<Hello>("/hello")) {
        // The one route that answers an app of any age.
        is Told.Good -> told.value.update?.let { Told.TooOld(lineOf(it, 300)) } ?: told
        else -> told
    }

    suspend fun home(): Told<Home> = get("/home")
    suspend fun agents(): Told<Agents> = get("/agents")
    suspend fun chats(): Told<Chats> = get("/chats")
    suspend fun tasks(): Told<Tasks> = get("/tasks")
    suspend fun waiting(): Told<Waiting> = get("/waiting")
    suspend fun device(): Told<Device> = get("/device")
    suspend fun messages(chatId: String, topicId: String?, limit: Int, before: String? = null): Told<Messages> = get(
        "/chats/${segment(chatId)}/messages",
        "limit=$limit" + (topicId?.let { "&topic=${segment(it)}" } ?: "") + (before?.let { "&before=${segment(it)}" } ?: ""),
    )

    suspend fun task(taskId: String): Told<TaskDetail> = get("/tasks/${segment(taskId)}")

    /** The caller keeps `ask` to see whether it may have arrived. */
    suspend fun send(ask: Ask): Told<Sent> = door.ask(ask) { scoreJson.decodeFromString(it) }
    fun sending(chatId: String, key: String, text: String, files: List<String>, topicId: String?, home: Boolean) = Ask(
        "POST", "$ROOT/chats/${segment(chatId)}/messages",
        scoreJson.encodeToString(SendRequest.serializer(), SendRequest(key, text, files, topicId, home)),
    )

    suspend fun stop(chatId: String, messageId: String): Told<Unit> = post("/chats/${segment(chatId)}/messages/${segment(messageId)}/stop", "{}")
    /** "Add X" under a message that names somebody who isn't in the room. Pressed twice it is done once. */
    suspend fun add(chatId: String, messageId: String, agentId: String): Told<Unit> =
        post("/chats/${segment(chatId)}/messages/${segment(messageId)}/add", jsonOf("agentId" to JsonPrimitive(agentId)))
    suspend fun read(chatId: String, messageId: String): Told<Unit> = post("/chats/${segment(chatId)}/read", jsonOf("messageId" to JsonPrimitive(messageId)))

    /** One text, or a list when several could be chosen. */
    suspend fun answer(question: Question, chosen: List<String>): Told<Unit> {
        val answer = if (question.many) JsonArray(chosen.map(::JsonPrimitive)) else JsonPrimitive(chosen.single())
        return post("/waiting/questions/${segment(question.id)}", jsonOf("answer" to answer))
    }

    suspend fun upload(ask: Ask): Told<Upload> = files.ask(ask) { scoreJson.decodeFromString(it) }
    fun uploading(name: String, type: String?, file: Outgoing) =
        Ask("POST", "$ROOT/files", query = "name=${segment(name)}" + (type?.let { "&type=${segment(it)}" } ?: ""), file = file)

    suspend fun file(chatId: String, messageId: String, n: Int): Told<ByteArray> =
        files.fetch(Ask("GET", "$ROOT/chats/${segment(chatId)}/messages/${segment(messageId)}/files/$n", wantsFile = true))

    suspend fun change(settings: PhoneSettings): Told<PhoneSettings> = door.ask(
        Ask("PUT", "$ROOT/device/settings", scoreJson.encodeToString(PhoneSettings.serializer(), settings)),
    ) { scoreJson.decodeFromString(it) }

    /** The phone unlinks itself. */
    suspend fun unlink(): Told<Unit> = door.ask(Ask("DELETE", "$ROOT/device")) { }

    private suspend inline fun <reified T> get(path: String, query: String? = null): Told<T> =
        door.ask(Ask("GET", ROOT + path, query = query)) { scoreJson.decodeFromString<T>(it) }

    private suspend fun post(path: String, json: String): Told<Unit> = door.ask(Ask("POST", ROOT + path, json)) { }

    companion object {
        private const val ROOT = "/app/v1"

        /** What has changed since `from`, and then what changes. Without it: from now on. */
        fun stream(from: Mark?) = Ask("GET", "$ROOT/stream", query = from?.let { "since=${it.seq}&epoch=${segment(it.epoch)}" })
        private fun jsonOf(vararg fields: Pair<String, JsonElement>) = JsonObject(mapOf(*fields)).toString()

        /** An id is anything up to 256 signs; none of them may become a path of its own. */
        private fun segment(id: String): String = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
    }
}
