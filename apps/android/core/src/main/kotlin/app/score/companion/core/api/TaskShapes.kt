package app.score.companion.core.api

import app.score.companion.core.task.When
import java.time.Instant
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull

// The tasks of docs/APP-API.md, as in Shapes.kt.

@Serializable
class Task(
    val id: String, val key: String, val title: String, val column: String,
    val agentId: String?, val chatId: String?, val note: String?, val changedAt: String,
    /** Only while it hasn't begun. */
    val start: Start? = null,
    /** What it needs from the person; null: nothing. */
    val need: Need? = null,
    /** What its card says beyond its place. */
    val said: String? = null,
    /** The work it gave out and waits for. */
    val gaveOut: List<GaveOut> = emptyList(),
    /** Done, and nobody has opened its result yet. */
    val resultNew: Boolean = false,
) {
    init { id(id) }

    @Transient
    val changed: Instant = instant(changedAt)
}

/** `check`: whether the person looks at results before they count as done, unless a task says it. */
@Serializable
class Tasks(val items: List<Task>, val check: Boolean = false) { init { most(items, MOST) } }

/** `kind` and `action` may be of a newer Score: `words` and `label` say them, so none has to be known here. */
@Serializable
class Need(val kind: String, val words: String = "", val why: String = "", val choices: List<String> = emptyList(), val buttons: List<Button> = emptyList()) {
    init { most(choices, 100); most(buttons, 100) }

    @Serializable
    class Button(val action: String, val label: String)
}

/** What the person can do with a task now. `asks`: what comes first; null: nothing. */
@Serializable
class Move(val action: String, val label: String, val asks: String? = null)

/** What its last try cost. `usd` null: nobody knows. `atLeast`: some of it is missing. */
@Serializable
class Cost(val usd: Double? = null, val estimated: Boolean = false, val atLeast: Boolean = false) {
    init { require(usd == null || usd >= 0) { "cost" } }
}

@Serializable
class Happened(val at: String, val agentId: String? = null, val text: String) {
    @Transient
    val then: Instant = instant(at)
}

/** All of one task. What an older Score doesn't send is left out, and then nothing can be pressed. */
@Serializable
class TaskDetail(
    val id: String, val title: String, val agentId: String?, val chatId: String?, val doneAt: String?, val result: Message?,
    /** What its agent wrote about it, or that it wrote nothing. */
    val said: String? = null,
    val key: String = "", val column: String = "", val note: String? = null, val changedAt: String = "",
    val start: Start? = null, val need: Need? = null, val gaveOut: List<GaveOut> = emptyList(), val resultNew: Boolean = false,
    val text: String = "", val history: List<Happened> = emptyList(),
    /** What waits for a Start that is signed. */
    @Serializable(OrUnread::class) val starting: StartCard? = null,
    val moves: List<Move> = emptyList(), val edits: List<String> = emptyList(),
    /** Why something about it is done on the web only. */
    val onlyInScore: String? = null,
    val check: Boolean = false, val tookSec: Long? = null, val cost: Cost? = null,
    /** While it is worked on: the agent whose screen shows it. */
    val screen: String? = null,
) {
    init { id(id); most(history, 1_000); most(moves, 100); screen?.let(::id) }

    @Transient
    val done: Instant? = doneAt?.let(::instant)

    /** Its Start is signed, and this app can't read what it would sign. */
    val isStartUnread: Boolean get() = starting == null && moves.any { it.asks == "finger" }

    fun move(action: String): Move? = moves.find { it.action == action }
    fun canChange(what: String) = what in edits
}

/** All that an agent gets when its work is started: every word of it is shown, and exactly that is signed (`answer/StartYes.kt`). */
@Serializable
class StartCard(
    val id: String, val key: String, val title: String, val agentId: String, val agentName: String, val chatName: String?,
    val changedAt: String, val kind: String, val why: String, val at: String?, val late: String?, val rule: String,
    val after: List<String>, val folders: List<String>, val parts: List<Part>, val digest: String, val onlyInScore: String? = null,
) {
    init { id(id); id(agentId); most(after, 100); most(folders, 1_000); most(parts, 1_000) }

    /** `from`: whose words these are; null: the task's own, or Score's. `outside`: they may come from outside. */
    @Serializable
    class Part(val kind: String, val from: String?, val lead: String, val text: String, val quoted: Boolean, val outside: Boolean)
}

/** One of a newer Score, which can't be read here, takes nothing else of its task with it. */
@OptIn(ExperimentalSerializationApi::class)
internal object OrUnread : KSerializer<StartCard?> {
    override val descriptor = StartCard.serializer().nullable.descriptor
    override fun serialize(encoder: Encoder, value: StartCard?) = encoder.encodeNullableSerializableValue(StartCard.serializer(), value)
    override fun deserialize(decoder: Decoder): StartCard? = (decoder as JsonDecoder).decodeJsonElement().takeUnless { it is JsonNull }?.let {
        try { scoreJson.decodeFromJsonElement(StartCard.serializer(), it) } catch (_: IllegalArgumentException) { null }
    }
}

@Serializable
class Started(val tasks: List<One>) {
    init { most(tasks, 100) }

    /** `state`: started, changed, moved_on, refused. */
    @Serializable
    class One(val id: String, val state: String, val message: String? = null)
}

@Serializable
internal class StartRequest(val tasks: List<Signed>, val now: Boolean, val signature: String) {
    @Serializable
    class Signed(val id: String, val digest: String)
}

@Serializable
internal class NewTaskRequest(
    val key: String, val title: String, val text: String? = null, val agentId: String? = null, @SerialName("when") val begins: When,
    val check: Boolean? = null, val notAfter: String? = null, val shared: String? = null,
)

@Serializable
internal class ActRequest(val key: String, val action: String, val seen: String, val text: String? = null)

@Serializable
internal class EditRequest(
    val key: String, val seen: String, val agentId: String? = null, @SerialName("when") val begins: When? = null, val check: Boolean? = null,
)
