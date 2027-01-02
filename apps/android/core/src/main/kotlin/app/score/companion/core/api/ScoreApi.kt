package app.score.companion.core.api

import app.score.companion.core.Base64Url
import app.score.companion.core.answer.AgentsYes
import app.score.companion.core.answer.StartYes
import app.score.companion.core.answer.Yes
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Door
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.Told
import app.score.companion.core.talk.POCKET_BEAT_SECONDS
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskChange
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The part of docs/APP-API.md that the app uses. Files and the pictures of screens each have a door of their own, so that a large one holds up nothing else.
 */
class ScoreApi(private val door: Door, private val files: Door = door, private val pictures: Door = door) {
    val notes = NoteCalls(door, files)

    suspend fun hello(): Told<Hello> = when (val told = get<Hello>("/hello")) {
        // The one route that answers an app of any age.
        is Told.Good -> told.value.update?.let { Told.TooOld(lineOf(it, 300)) } ?: told
        else -> told
    }

    /** The app that Score has ready for this phone, also for one that is too old for everything else. Null: none. */
    suspend fun newest(): Told<Newest?> = when (val told = get<Hello>("/hello")) {
        is Told.Good -> Told.Good(told.value.newest)
        is Told.Trouble -> told
    }

    /** Its bytes. Whoever asks looks at them before anything is done with them. */
    suspend fun update(): Told<ByteArray> = files.fetch(Ask("GET", "$ROOT/update", wantsFile = true))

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
    fun sending(chatId: String, key: String, text: String, files: List<String>, topicId: String?, home: Boolean, shared: String? = null) = Ask(
        "POST", "$ROOT/chats/${segment(chatId)}/messages",
        scoreJson.encodeToString(SendRequest.serializer(), SendRequest(key, text, files, topicId, home, shared?.let(SendRequest::Shared))),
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
            put("choice", JsonPrimitive(if (yes.covers == null) "approve" else "approve_job"))
            put("digest", JsonPrimitive(yes.digest))
            put("signature", JsonPrimitive(Base64Url.of(signature)))
            yes.covers?.let { put("covers", JsonPrimitive(it)) }
            yes.ticked?.let { put("ticked", JsonArray(it.map(::JsonPrimitive))) }
        }).toString(),
    )

    /** Lets nothing happen, so it needs no finger. */
    suspend fun refuse(approvalId: String): Told<Unit> = post("/waiting/approvals/${segment(approvalId)}", jsonOf("choice" to JsonPrimitive("refuse")))

    /** A task written on this phone. The caller keeps `ask`, as with a message. */
    fun making(task: NewTask) = Ask("POST", "$ROOT/tasks", scoreJson.encodeToString(NewTaskRequest.serializer(), task.toRequest()))

    /** One press on a task that stood on the screen as of `seen`. The same key again is the same press. */
    suspend fun act(taskId: String, key: String, action: String, seen: String, text: String? = null): Told<Sent> =
        send(Ask("POST", "$ROOT/tasks/${segment(taskId)}/act", scoreJson.encodeToString(ActRequest.serializer(), ActRequest(key, action, seen, text))))

    /** Who does it, when it starts, whether the person looks first: all of it, or nothing. */
    suspend fun edit(taskId: String, key: String, seen: String, change: TaskChange): Told<Sent> = send(
        Ask(
            "POST", "$ROOT/tasks/${segment(taskId)}/edit",
            scoreJson.encodeToString(EditRequest.serializer(), EditRequest(key, seen, change.agentId, change.begins, change.check)),
        ),
    )

    /** With the signature of the key that needs the finger or the PIN. */
    suspend fun start(yes: StartYes, signature: ByteArray): Told<Started> = door.ask(
        Ask(
            "POST", "$ROOT/tasks/start",
            scoreJson.encodeToString(StartRequest.serializer(), StartRequest(listOf(StartRequest.Signed(yes.taskId, yes.digest)), yes.now, Base64Url.of(signature))),
        ),
    ) { scoreJson.decodeFromString(it) }

    /** A file of its result, whichever chat that was written in. `messageId`: the result that was read; Score gives no file of a later one. */
    suspend fun taskFile(taskId: String, messageId: String, n: Int): Told<ByteArray> =
        files.fetch(Ask("GET", "$ROOT/tasks/${segment(taskId)}/files/$n", query = "message=${segment(messageId)}", wantsFile = true))

    /** Reports, by the days of this phone's time zone. */
    suspend fun report(range: String, timezone: String): Told<Report> = page("/reports", "range=${segment(range)}&tz=${segment(timezone)}")
    suspend fun agentsSettings(): Told<AgentsSettings> = page("/settings/agents")
    suspend fun models(agentId: String): Told<AgentModels> = page("/settings/agents/${segment(agentId)}/models")

    /** Makes things calmer, so it needs no finger. `seen`: since when the phone showed it as paused; null: not. */
    suspend fun pauseAll(seen: String?): Told<AgentsActed> = acts("pause-all", jsonOf("seen" to JsonPrimitive(seen)))
    suspend fun pause(agentId: String, seen: String?): Told<AgentsActed> = acts("agents/${segment(agentId)}/pause", jsonOf("seen" to JsonPrimitive(seen)))

    /** With the signature of the key that needs the finger or the PIN. */
    suspend fun agents(yes: AgentsYes, signature: ByteArray): Told<AgentsActed> {
        val signed = "signature" to JsonPrimitive(Base64Url.of(signature))
        return when (yes) {
            is AgentsYes.ResumeAll -> acts("resume-all", jsonOf("seen" to JsonPrimitive(yes.seen), signed))
            is AgentsYes.Resume -> acts("agents/${segment(yes.agentId)}/resume", jsonOf("seen" to JsonPrimitive(yes.seen), signed))
            is AgentsYes.Model -> acts("agents/${segment(yes.agentId)}/model", jsonOf("from" to jsonOf(yes.from), "seen" to JsonPrimitive(yes.seen), "to" to jsonOf(yes.to), signed))
        }
    }
    private fun jsonOf(model: ModelChoice) = scoreJson.encodeToJsonElement(ModelChoice.serializer(), model)
    private suspend fun acts(path: String, json: String): Told<AgentsActed> = door.ask(Ask("POST", "$ROOT/settings/$path", json)) { scoreJson.decodeFromString(it) }

    /** The list is of one page; everything about one screen goes over the way of its pictures. */
    suspend fun screens(): Told<Screens> = page("/screens")
    suspend fun screen(agentId: String): Told<ScreenDetail> = pictures.ask(Ask("GET", "$ROOT/screens/${segment(agentId)}", isOfOnePage = true)) { scoreJson.decodeFromString(it) }

    /** `after`: the number of the one that the phone has. Null: that is still the one. */
    suspend fun screenPicture(agentId: String, isFull: Boolean, after: Long?): Told<ScreenPicture?> {
        val query = "size=${if (isFull) "full" else "small"}" + (after?.let { "&after=$it" } ?: "")
        return when (val told = pictures.fetchTagged(Ask("GET", "$ROOT/screens/${segment(agentId)}/picture", query = query, wantsFile = true, isOfOnePage = true, mostBytes = LARGEST_PICTURE))) {
            is Told.Good -> {
                val (png, tag) = told.value ?: return Told.Good(null)
                tag.trim('"').toLongOrNull()?.let { Told.Good(ScreenPicture(it, png)) } ?: Told.NotUnderstood
            }
            is Told.Trouble -> told
        }
    }

    /** Ends this work and no other. The same key again is the same press. */
    suspend fun stopScreen(agentId: String, key: String, run: String): Told<Stopped> =
        door.ask(Ask("POST", "$ROOT/screens/${segment(agentId)}/stop", scoreJson.encodeToString(StopRequest.serializer(), StopRequest(key, run)))) { scoreJson.decodeFromString(it) }

    suspend fun upload(ask: Ask): Told<Upload> = files.ask(ask) { scoreJson.decodeFromString(it) }
    fun uploading(name: String, type: String?, file: Outgoing) =
        Ask("POST", "$ROOT/files", query = "name=${segment(name)}" + (type?.let { "&type=${segment(it)}" } ?: ""), file = file)

    suspend fun file(chatId: String, messageId: String, n: Int): Told<ByteArray> =
        files.fetch(Ask("GET", "$ROOT/chats/${segment(chatId)}/messages/${segment(messageId)}/files/$n", wantsFile = true))

    /** What a reply names as a picture: a picture, a drawing or a page. */
    suspend fun named(chatId: String, messageId: String, n: Int): Told<NamedFile> = named("/chats/${segment(chatId)}/messages/${segment(messageId)}/drawn/$n", null)
    suspend fun taskNamed(taskId: String, messageId: String, n: Int): Told<NamedFile> = named("/tasks/${segment(taskId)}/drawn/$n", "message=${segment(messageId)}")

    private suspend fun named(path: String, query: String?): Told<NamedFile> = when (val told = files.fetchNamed(Ask("GET", ROOT + path, query = query, wantsFile = true, mostBytes = LARGEST_NAMED))) {
        is Told.Good -> told.value.let { (bytes, says) -> Told.Good(NamedFile(says["x-score-kind"].orEmpty(), lineOf(unescaped(says["x-score-title"].orEmpty()), 80), bytes)) }
        is Told.Trouble -> told
    }
    private fun unescaped(title: String) = try { java.net.URLDecoder.decode(title.replace("+", "%2B"), "UTF-8") } catch (_: IllegalArgumentException) { "" }

    suspend fun change(settings: PhoneSettings): Told<PhoneSettings> = door.ask(
        Ask("PUT", "$ROOT/device/settings", scoreJson.encodeToString(PhoneSettings.serializer(), settings)),
    ) { scoreJson.decodeFromString(it) }

    /** The phone unlinks itself. */
    suspend fun unlink(): Told<Unit> = door.ask(Ask("DELETE", "$ROOT/device")) { }

    private suspend inline fun <reified T> get(path: String, query: String? = null): Told<T> =
        door.ask(Ask("GET", ROOT + path, query = query)) { scoreJson.decodeFromString<T>(it) }

    /** What only one page under You shows. */
    private suspend inline fun <reified T> page(path: String, query: String? = null): Told<T> =
        door.ask(Ask("GET", ROOT + path, query = query, isOfOnePage = true)) { scoreJson.decodeFromString<T>(it) }

    private suspend fun post(path: String, json: String): Told<Unit> = door.ask(Ask("POST", ROOT + path, json)) { }

    companion object {
        internal const val ROOT = "/app/v1"
        private const val LARGEST_PICTURE = 4L * 1024 * 1024
        private const val LARGEST_NAMED = 10L * 1024 * 1024

        /** What has changed since `from`, and then what changes. Without it: from now on. */
        fun stream(from: Mark?, inPocket: Boolean = false) = Ask(
            "GET", "$ROOT/stream",
            query = listOfNotNull(from?.let { "since=${it.seq}&epoch=${segment(it.epoch)}" }, "notices=1&beat=$POCKET_BEAT_SECONDS".takeIf { inPocket })
                .ifEmpty { null }?.joinToString("&"),
        )
        private fun jsonOf(vararg fields: Pair<String, JsonElement>) = JsonObject(mapOf(*fields)).toString()

        /** An id is anything up to 256 signs; none of them may become a path of its own. */
        internal fun segment(id: String): String = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
    }
}
