package app.score.companion.core.api

import app.score.companion.core.Base64Url
import app.score.companion.core.answer.Yes
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Door
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.Told
import app.score.companion.core.talk.POCKET_BEAT_SECONDS
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The part of docs/APP-API.md that the app uses. Later parts add their routes here: tasks (A4). Files have a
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
    suspend fun answer(question: Question, chosen: List<String>): Told<Unit> =
        answer(question.id, if (question.many) JsonArray(chosen.map(::JsonPrimitive)) else JsonPrimitive(chosen.single()))

    /** One that Score offered with its notification. */
    suspend fun answer(questionId: String, chosen: String): Told<Unit> = answer(questionId, JsonPrimitive(chosen))

    private suspend fun answer(questionId: String, answer: JsonElement): Told<Unit> = post("/waiting/questions/${segment(questionId)}", jsonOf("answer" to answer))

    /** With the signature of the key that needs the finger or the PIN. */
    suspend fun approve(yes: Yes, signature: ByteArray): Told<Unit> = post(
        "/waiting/approvals/${segment(yes.approvalId)}",
        JsonObject(buildMap {
            put("choice", JsonPrimitive("approve"))
            put("digest", JsonPrimitive(yes.digest))
            put("signature", JsonPrimitive(Base64Url.of(signature)))
            yes.ticked?.let { put("ticked", JsonArray(it.map(::JsonPrimitive))) }
        }).toString(),
    )

    /** Lets nothing happen, so it needs no finger. */
    suspend fun refuse(approvalId: String): Told<Unit> = post("/waiting/approvals/${segment(approvalId)}", jsonOf("choice" to JsonPrimitive("refuse")))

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
        fun stream(from: Mark?, inPocket: Boolean = false) = Ask(
            "GET", "$ROOT/stream",
            query = listOfNotNull(from?.let { "since=${it.seq}&epoch=${segment(it.epoch)}" }, "notices=1&beat=$POCKET_BEAT_SECONDS".takeIf { inPocket })
                .ifEmpty { null }?.joinToString("&"),
        )
        private fun jsonOf(vararg fields: Pair<String, JsonElement>) = JsonObject(mapOf(*fields)).toString()

        /** An id is anything up to 256 signs; none of them may become a path of its own. */
        private fun segment(id: String): String = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
    }
}
