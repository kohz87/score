package app.score.companion.core.api

import app.score.companion.core.net.Ask
import app.score.companion.core.net.Door
import app.score.companion.core.net.Told

/**
 * The part of docs/APP-API.md that the app uses. Later parts add their routes here: messages and files (A2), answers and the
 * stream (A3), tasks (A4).
 */
class ScoreApi(private val door: Door) {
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
    suspend fun messages(chatId: String, topicId: String?, limit: Int): Told<Messages> =
        get("/chats/${segment(chatId)}/messages", "limit=$limit" + (topicId?.let { "&topic=${segment(it)}" } ?: ""))

    suspend fun change(settings: PhoneSettings): Told<PhoneSettings> = door.ask(
        Ask("PUT", "$ROOT/device/settings", scoreJson.encodeToString(PhoneSettings.serializer(), settings)),
    ) { scoreJson.decodeFromString(it) }

    /** The phone unlinks itself. */
    suspend fun unlink(): Told<Unit> = door.ask(Ask("DELETE", "$ROOT/device")) { }

    private suspend inline fun <reified T> get(path: String, query: String? = null): Told<T> =
        door.ask(Ask("GET", ROOT + path, query = query)) { scoreJson.decodeFromString<T>(it) }

    private companion object {
        const val ROOT = "/app/v1"

        /** An id is anything up to 256 signs; none of them may become a path of its own. */
        fun segment(id: String): String = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
    }
}
