package app.score.companion.model

import app.score.companion.core.answer.Review
import app.score.companion.core.answer.StartReview
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Chat
import app.score.companion.core.api.Device
import app.score.companion.core.api.Home
import app.score.companion.core.api.Newest
import app.score.companion.core.api.Question
import app.score.companion.core.api.Task
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Place
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.OnItsWay
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.Talk
import app.score.companion.core.task.NewTask
import java.time.Instant

/** What the whole app shows. */
sealed interface Stage {
    /** The first moment, until the store is read. */
    data object Opening : Stage

    data class Linking(val step: LinkStep) : Stage

    /** The phone can't read its link now. Nothing is deleted; it tries again. */
    data object CantRead : Stage

    data object Locked : Stage

    data object Inside : Stage

    /** Score said that the person removed this phone. Its link is deleted. */
    data object Removed : Stage

    data class TooOld(val message: String) : Stage
}

sealed interface LinkStep {
    /** `trouble`: why the last try ended. */
    data class Ready(val trouble: Ended? = null) : LinkStep

    data object Reaching : LinkStep

    data class Number(val digits: String, val approves: Boolean) : LinkStep
}

sealed interface Connection {
    data object Connecting : Connection

    data class Here(val place: Place) : Connection

    data class NotReached(val nextTry: Instant, val failure: Failure) : Connection

    /** Removed in Score, or the door is shut: Score doesn't say which. */
    data object ShutOut : Connection

    /** Reached, and something was wrong with an answer. */
    data class Trouble(val sentence: String) : Connection
}

/** One of the four places. */
enum class At { HOME, CHATS, TASKS, YOU }

/** A chat, or one conversation in it, as the main agent's on Home. */
data class ChatKey(val chatId: String, val topicId: String? = null)

/** What the person looks at. Only that is kept up to date; the rest is read when they go there. */
data class Shown(val at: At = At.HOME, val chat: ChatKey? = null, val task: String? = null, val page: Page? = null, val screen: String? = null)

/** One task, while its page is open. */
sealed interface Outcome {
    val taskId: String

    data class Reading(override val taskId: String) : Outcome
    data class There(override val taskId: String, val task: TaskDetail) : Outcome
    data class Not(override val taskId: String, val sentence: String) : Outcome
}

/** The name that the notification of this has (`apps/server/src/phone/api/standing.ts`). */
fun noticeIdOf(item: WaitingItem): String = when (item) {
    is Approval -> "approval:${item.id}"
    is Question -> "question:${item.id}"
    else -> item.id
}

/** All that was read, in memory only. Null: not read yet. */
data class Inside(
    val connection: Connection = Connection.Connecting,
    /** Of the last whole reading. */
    val readAt: Instant? = null,
    val home: Home? = null,
    val talks: Map<ChatKey, Talk> = emptyMap(),
    /** Chats whose older messages are on their way, and those where that failed. */
    val olderAsked: Set<ChatKey> = emptySet(),
    val olderFailed: Set<ChatKey> = emptySet(),
    val agents: Map<String, Agent> = emptyMap(),
    val chats: List<Chat>? = null,
    val tasks: List<Task>? = null,
    val waiting: List<WaitingItem> = emptyList(),
    /** Those that came while the person looks, by their notifications' names, until they are seen. */
    val fresh: Set<String> = emptySet(),
    /** When that was read, and up to which number of Score's log it holds. */
    val waitingAt: Instant? = null,
    val waitingSeq: Long = 0,
    /** How far each approval was read, and what is ticked in it. */
    val reviews: Map<String, Review> = emptyMap(),
    val device: Device? = null,
    /** Written on this phone, and waiting until Score has it. */
    val letters: List<Letter> = emptyList(),
    val onItsWay: Map<String, OnItsWay> = emptyMap(),
    /** What went wrong with one of them alone; it is tried again by itself. Both by the key of the message. */
    val held: Map<String, Told.Trouble> = emptyMap(),
    /** What waits can't be read now. */
    val cantReadLetters: Boolean = false,
    /** Notes that were written on here and aren't in Score yet. */
    val unsavedNotes: Int = 0,
    val cantReadNotes: Boolean = false,
    /** Score has these, by the id it gave them; the chat doesn't show them yet. */
    val sent: Map<String, Letter> = emptyMap(),
    /** Questions and approvals whose answer is on its way. */
    val answering: Set<String> = emptySet(),
    /** Agents that are being added to a room, by their message. */
    val adding: Set<Pair<String, String>> = emptySet(),
    val outcome: Outcome? = null,
    /** What the pages under You show. */
    val you: UnderYou = UnderYou(),
    /** How far the card of its Start was read. */
    val starting: StartReview? = null,
    /** Whether results are looked at before they count as done, unless a task says it; null: not read yet. */
    val check: Boolean? = null,
    /** Tasks written on this phone that Score doesn't have, and what went wrong with one of them alone. */
    val kept: List<NewTask> = emptyList(),
    val keptHeld: Map<String, Told.Trouble> = emptyMap(),
    /** Score has these, by the id it gave them; the board doesn't show them yet. */
    val made: Map<String, NewTask> = emptyMap(),
    val lockAfterMinutes: Int = 5,
    /** How the person wants to be told; null: not asked yet. */
    val way: Way? = null,
    val tell: TellState = TellState(),
    /** The notification they came in by, until its card stands there. */
    val cameFor: CameFor? = null,
    /** What another app handed over, and then where it went. */
    val share: Share? = null,
    val sharedTo: SharedTo? = null,
    /** An app that Score has ready and that is newer than this one; the newest that the bell told of; and how far the person is with it. */
    val newest: Newest? = null,
    val toldOfApp: Int = 0,
    val getting: Getting? = null,
    /** False: this phone has no screen lock, so the app can't ask for one. */
    val canLock: Boolean = true,
    /** A short sentence at the bottom, for a moment. */
    val notice: String? = null,
) {
    /** Of those that came, what still waits: an answer given anywhere takes it away. */
    val arrived: List<WaitingItem> get() = waiting.associateBy(::noticeIdOf).let { fresh.mapNotNull(it::get) }

    fun approval(id: String): Approval? = waiting.firstOrNull { it.id == id } as? Approval

    /** As it was read now. One that isn't open any more is nobody's. */
    fun withTask(task: TaskDetail): Inside = if (outcome?.taskId != task.id) this
        else copy(outcome = Outcome.There(task.id, task), starting = task.starting?.let { StartReview.of(it, starting) })

    /** The conversation with the main agent. */
    val mainChat: ChatKey? get() = home?.main?.let { ChatKey(it.chatId, it.topicId) }

    /** What the person wrote in this chat and the chat doesn't show yet, in their order. */
    fun waitingIn(key: ChatKey): List<Letter> {
        val there = talks[key]?.items.orEmpty().mapTo(HashSet()) { it.id }
        val sent = sent.filterKeys { it !in there }.values
        return (sent + letters.filter { one -> sent.none { it.key == one.key } }).filter { it.chatId == key.chatId && (key.topicId == null || it.topicId == key.topicId) }
    }

    /** Another one of the same chat has to go before it. */
    fun isBehind(letter: Letter): Boolean =
        letters.takeWhile { it.key != letter.key }.any { one -> one.chatId == letter.chatId && sent.values.none { it.key == one.key } }
}
