package app.score.companion.model

import app.score.companion.core.api.Agent
import app.score.companion.core.api.Chat
import app.score.companion.core.api.Device
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.Task
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Place
import java.time.Instant

/** What the whole app shows. */
sealed interface Stage {
    /** The first moment, until the store is read. */
    data object Opening : Stage

    data class Linking(val step: LinkStep) : Stage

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

/** All that was read, in memory only. Null: not read yet. */
data class Inside(
    val connection: Connection = Connection.Connecting,
    /** Of the last whole reading. */
    val readAt: Instant? = null,
    val home: Home? = null,
    val messages: List<Message> = emptyList(),
    val agents: Map<String, Agent> = emptyMap(),
    val chats: List<Chat>? = null,
    val tasks: List<Task>? = null,
    val waiting: List<WaitingItem> = emptyList(),
    val device: Device? = null,
    val lockAfterMinutes: Int = 5,
    /** False: this phone has no screen lock, so the app can't ask for one. */
    val canLock: Boolean = true,
    /** A short sentence at the bottom, for a moment. */
    val notice: String? = null,
)
