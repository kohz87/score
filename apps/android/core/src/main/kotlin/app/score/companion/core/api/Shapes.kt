package app.score.companion.core.api

import java.time.Instant
import java.time.format.DateTimeParseException
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// What the app reads of docs/APP-API.md, each shape checked in its `init`: an answer that breaks one rule isn't used at all.
// Fields and values this version doesn't know are passed over, for Score may be newer than the app.

internal val scoreJson = Json { ignoreUnknownKeys = true }

/** "." and ".." would climb in a path. */
private fun id(text: String) = require(text.length in 1..256 && text != "." && text != "..") { "id" }
private fun count(n: Int) = require(n >= 0) { "count" }
private fun <T> most(list: List<T>, n: Int) = require(list.size <= n) { "too many" }
private fun instant(text: String): Instant = try {
    Instant.parse(text)
} catch (e: DateTimeParseException) {
    throw IllegalArgumentException(e)
}
private val UUID = Regex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
private val TIME = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
private val COLOUR = Regex("#[0-9a-fA-F]{6}")
private const val MOST = 5_000

@Serializable
class Hello(val api: Int, val update: String? = null, val phone: Phone) {
    @Serializable
    class Phone(val id: String, val name: String, val approves: Boolean) {
        init { require(UUID.matches(id)) { "phone id" } }
    }
}

@Serializable
class Home(val main: Main?, val waiting: Int, val working: Int) {
    init { count(waiting); count(working) }

    @Serializable
    class Main(val agentId: String, val chatId: String, val topicId: String) {
        init { id(agentId); id(chatId); id(topicId) }
    }
}

@Serializable
class Agent(val id: String, val name: String, val role: String, val color: String, val shape: String, val state: String, val doing: String?) {
    init {
        id(id)
        require(COLOUR.matches(color)) { "colour" }
    }
}

@Serializable
class Agents(val items: List<Agent>) { init { most(items, MOST) } }

@Serializable
class Chat(
    val id: String, val kind: String, val name: String, val agentId: String?, val members: List<String>,
    val unread: Int, val working: List<String>, val archived: Boolean,
) {
    init { id(id); count(unread); most(members, MOST) }
}

@Serializable
class Chats(val items: List<Chat>) { init { most(items, MOST) } }

@Serializable
class Task(
    val id: String, val key: String, val title: String, val column: String,
    val agentId: String?, val chatId: String?, val note: String?, val changedAt: String,
) {
    init { id(id) }

    @Transient
    val changed: Instant = instant(changedAt)
}

@Serializable
class Tasks(val items: List<Task>) { init { most(items, MOST) } }

@Serializable
class Message(val id: String, val agentId: String?, val at: String, val writing: Boolean, val parts: List<Part>) {
    init { id(id); most(parts, 1_000) }

    @Transient
    val written: Instant = instant(at)
}

@Serializable
class Messages(val items: List<Message>, val before: String?) { init { most(items, 50) } }

@Serializable(with = PartByKind::class)
sealed interface Part

@Serializable
class TextPart(val text: String) : Part

@Serializable
class StepsPart(val count: Int) : Part { init { count(count) } }

@Serializable
class FilePart(val n: Int, val name: String) : Part { init { count(n) } }

/** Something that only Score's pages show, with its sentence. */
@Serializable
class OtherPart(val text: String) : Part

/** An approval in the chat (it stands under what waits), or a kind of a newer Score. */
@Serializable
class UnknownPart(val kind: String) : Part

internal object PartByKind : JsonContentPolymorphicSerializer<Part>(Part::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<Part> = when (kindOf(element)) {
        "text" -> TextPart.serializer()
        "steps" -> StepsPart.serializer()
        "file" -> FilePart.serializer()
        "other" -> OtherPart.serializer()
        else -> UnknownPart.serializer()
    }
}

@Serializable
class Waiting(val items: List<@Serializable(with = WaitingByKind::class) WaitingItem>) { init { most(items, MOST) } }

@Serializable
sealed interface WaitingItem {
    val id: String
    val chatId: String?
}

@Serializable
class Approval(
    override val id: String, val agentId: String, val agentName: String, val title: String, val command: String, val lines: List<String>,
    override val chatId: String?,
) : WaitingItem { init { id(id); id(agentId); most(lines, MOST) } }

@Serializable
class Question(override val id: String, val agentId: String, val question: String, override val chatId: String?) : WaitingItem { init { id(id); id(agentId) } }

/** Only Score's own pages can answer it. */
@Serializable
class OtherWaiting(override val id: String, val text: String, override val chatId: String?) : WaitingItem { init { id(id) } }

/** This app is too old to know the kind: "Open Score for this". */
@Serializable
class UnknownWaiting(override val id: String, override val chatId: String? = null) : WaitingItem { init { id(id) } }

internal object WaitingByKind : JsonContentPolymorphicSerializer<WaitingItem>(WaitingItem::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<WaitingItem> = when (kindOf(element)) {
        "approval" -> Approval.serializer()
        "question" -> Question.serializer()
        "other" -> OtherWaiting.serializer()
        else -> UnknownWaiting.serializer()
    }
}

private fun kindOf(element: JsonElement) = element.jsonObject["kind"]?.jsonPrimitive?.content

@Serializable
class Device(val id: String, val name: String, val linkedAt: String, val approves: Boolean, val settings: PhoneSettings) {
    init { require(UUID.matches(id)) { "phone id" } }

    @Transient
    val linked: Instant = instant(linkedAt)
}

/** What may interrupt. Read from Score and written back whole. */
@Serializable
data class PhoneSettings(val waits: Boolean, val done: Boolean, val messages: Boolean, val hideDetails: Boolean, val quiet: Quiet) {
    @Serializable
    data class Quiet(val on: Boolean, val from: String, val to: String, val timezone: String) {
        init {
            require(TIME.matches(from) && TIME.matches(to)) { "time" }
            require(timezone.length in 1..64) { "time zone" }
        }
    }
}

@Serializable
internal class LinkAnswer(val nonce: String, val proof: String)

@Serializable
internal class LinkState(val state: String)

@Serializable
internal class LinkRequest(val name: String, val approval: Key?, val proof: String) {
    @Serializable
    class Key(val key: String, val signature: String)
}
