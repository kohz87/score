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
internal fun id(text: String) = require(text.length in 1..256 && text != "." && text != "..") { "id" }
internal fun count(n: Int) = require(n >= 0) { "count" }
internal fun <T> most(list: List<T>, n: Int) = require(list.size <= n) { "too many" }
internal fun instant(text: String): Instant = try {
    Instant.parse(text)
} catch (e: DateTimeParseException) {
    throw IllegalArgumentException(e)
}
private val UUID = Regex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
private val TIME = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
private val COLOUR = Regex("#[0-9a-fA-F]{6}")
internal const val MOST = 5_000

@Serializable
class Hello(val api: Int, val update: String? = null, val phone: Phone, val seq: Long = 0, val epoch: String = "",
    @Serializable(NewestOrNull::class) val newest: Newest? = null,
) {
    @Serializable
    class Phone(val id: String, val name: String, val approves: Boolean) {
        init { require(UUID.matches(id)) { "phone id" } }
    }
}

@Serializable
class Home(val main: Main?, val waiting: Int, val working: Int, val results: List<Result> = emptyList(), val screen: Screen? = null) {
    init { count(waiting); count(working); most(results, 20) }

    /** The live screen that was worked on last; `more`: so many others are live too. */
    @Serializable
    class Screen(val agentId: String, val what: String? = null, val more: Int = 0) { init { id(agentId); count(more) } }

    /** A task that was finished lately. */
    @Serializable
    class Result(val taskId: String, val title: String, val agentId: String?, val doneAt: String) {
        init { id(taskId) }

        @Transient
        val done: Instant = instant(doneAt)
    }

    @Serializable
    class Main(val agentId: String, val chatId: String, val topicId: String) {
        init { id(agentId); id(chatId); id(topicId) }
    }
}

@Serializable
class Agent(
    val id: String, val name: String, val role: String, val color: String, val shape: String, val state: String, val doing: String?,
    /** Why it can't be given a task now; null: it can, or an older Score doesn't say. */
    val noTasks: String? = null,
) {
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
    val unread: Int, val working: List<String>, val archived: Boolean, val last: Last? = null,
) {
    init { id(id); count(unread); most(members, MOST) }

    /** The last words in it. `agentId` null: the person. `fromOthers`: some of them are somebody else's, whoever sent them. */
    @Serializable
    class Last(val at: String, val agentId: String?, val text: String, val fromOthers: Boolean = false) {
        @Transient
        val said: Instant = instant(at)
    }
}

@Serializable
class Chats(val items: List<Chat>, val asOfSeq: Long = 0) { init { most(items, MOST) } }

@Serializable
class Message(
    val id: String, val agentId: String?, val at: String, val writing: Boolean, val parts: List<Part>, val chatId: String? = null,
    /** While it is written: the agent whose screen shows the work. */
    val screen: String? = null,
) {
    init { id(id); most(parts, 1_000); screen?.let(::id) }

    @Transient
    val written: Instant = instant(at)

    /** With what its agent has written since: Score puts it behind the last words, or begins some. */
    fun plus(append: String): Message {
        val last = parts.indexOfLast { it is TextPart }
        val more = if (last < 0) parts + TextPart(append) else parts.toMutableList().also { it[last] = (it[last] as TextPart).run { TextPart(text + append, fromOthers) } }
        return Message(id, agentId, at, writing, more, chatId, screen)
    }
}

@Serializable
class Messages(val items: List<Message>, val before: String?, val asOfSeq: Long = 0) { init { most(items, 50) } }

@Serializable(with = PartByKind::class)
sealed interface Part

/** `drawn`: the files that it names as pictures. Only when it is done, and only from a Score that can show them. */
@Serializable
class TextPart(val text: String, val fromOthers: Boolean = false, val drawn: List<NamedPart> = emptyList()) : Part { init { most(drawn, 1_000) } }

/** `![words](chart.svg)` between `from` and `to` of the text. `n`: what it is asked for by. `why`: Score won't show it. */
@Serializable
class NamedPart(val n: Int, val from: Int, val to: Int, val words: String = "", val kind: String = "", val why: String? = null)

/** What came for one of these. `kind`: what it is, whatever its name says. */
class NamedFile(val kind: String, val title: String, val bytes: ByteArray)

@Serializable
class StepsPart(val count: Int, val names: List<String> = emptyList()) : Part { init { count(count); most(names, 100) } }

/** `size` null: Score doesn't say. */
@Serializable
class FilePart(val n: Int, val name: String, val image: Boolean = false, val size: Long? = null) : Part { init { count(n) } }

/** It waits, or waited, for the person's yes. The card itself is among what waits. */
@Serializable
class ApprovalPart(val id: String) : Part

/** Something that only Score's pages show, with its sentence. */
@Serializable
class OtherPart(val text: String, val add: Add? = null) : Part {
    /** The message names an agent that isn't in the room (decision 233). `state`: `open` until the person adds it, then `added`. */
    @Serializable
    class Add(val agentId: String, val state: String) {
        init { id(agentId) }

        val isOpen: Boolean get() = state == "open"
    }
}

/** A kind of a newer Score. */
@Serializable
class UnknownPart(val kind: String) : Part

internal object PartByKind : JsonContentPolymorphicSerializer<Part>(Part::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<Part> = when (kindOf(element)) {
        "text" -> TextPart.serializer()
        "steps" -> StepsPart.serializer()
        "file" -> FilePart.serializer()
        "approval" -> ApprovalPart.serializer()
        "other" -> OtherPart.serializer()
        else -> UnknownPart.serializer()
    }
}

@Serializable
class Waiting(val items: List<@Serializable(with = WaitingByKind::class) WaitingItem>, val asOfSeq: Long = 0) { init { most(items, MOST) } }

@Serializable
sealed interface WaitingItem {
    val id: String
    val chatId: String?
}

@Serializable
class Approval(
    override val id: String, val agentId: String, val agentName: String, val title: String, val command: String, val lines: List<String>,
    override val chatId: String?,
    /** The card is about these calls, and then `command` is empty. */
    val list: Calls? = null,
    val at: String = "", val until: String? = null,
    /** SHA-256 over all of the card. The app makes its own from what it shows (`answer/Card.kt`) and says yes only when they are the same. */
    val digest: String = "",
    /** Why this phone can only refuse it; null: it can say yes. */
    val onlyInScore: String? = null,
    /** What a yes for the rest of the job covers, in Score's words. Null: only a yes for once, or an older Score. Not in `digest`; that yes signs it. */
    val forJob: String? = null,
) : WaitingItem { init { id(id); id(agentId); most(lines, MOST) } }

@Serializable
class Question(
    override val id: String, val agentId: String, val question: String, override val chatId: String?,
    /** None: the person writes the answer. */
    val options: List<String> = emptyList(),
    /** Several can be chosen. */
    val many: Boolean = false,
    val until: String? = null,
    val at: String = "",
) : WaitingItem { init { id(id); id(agentId); most(options, MOST) } }

/** Only Score's own pages can answer it. */
@Serializable
class OtherWaiting(
    override val id: String,
    val text: String,
    override val chatId: String?,
    val task: About? = null,
    /** What to do, and where in Score. */
    val where: String? = null,
    /** Of a task: what opens it. */
    val taskId: String? = null,
) : WaitingItem {
    init { id(id) }

    /** The task that waits. */
    @Serializable
    class About(val title: String, val said: String? = null, val need: Need? = null)
}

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
internal class SendRequest(
    val key: String, val text: String,
    // Left out when they are these.
    val files: List<String> = emptyList(), val topicId: String? = null, val home: Boolean = false, val shared: Shared? = null,
) {
    /** Words of another app, empty when only the files are from there. */
    @Serializable
    class Shared(val text: String)
}

/** `notStarted`: the new task is there and couldn't be started. */
@Serializable
class Sent(val id: String, val again: Boolean, val notStarted: Boolean = false) { init { id(id) } }

@Serializable
class Upload(val id: String) { init { require(UUID.matches(id)) { "file id" } } }

// The stream

@Serializable
class StreamHello(val epoch: String, val seq: Long)

/** Read it again: `chat`, `chats`, `waiting`, `task`, `agent`, `home`, `screen`, or something of a newer Score. */
@Serializable
class Changed(val what: String, val id: String?)

@Serializable
class Written(val chatId: String, val messageId: String, val append: String)

@Serializable
internal class LinkAnswer(val nonce: String, val proof: String)

@Serializable
internal class LinkState(val state: String)

@Serializable
internal class LinkRequest(val name: String, val approval: Key?, val proof: String) {
    @Serializable
    class Key(val key: String, val signature: String)
}
