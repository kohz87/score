package app.score.companion.core.api

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

// The screens of the agents (decision 237), as in Shapes.kt. A state or a kind of a newer Score is one that the app shows no picture for.

/** What the list says of one, and what its own page says too. */
interface OneScreen {
    val agentId: String
    /** `live`, `person`, `starting`, `off`, `web`. Only of a live one there are pictures. */
    val state: String
    val what: String?
    val step: String?
    val used: Instant?
    val stopped: Boolean
    val why: String?

    val isLive: Boolean get() = state == "live"
}

@Serializable
class ScreenRow(
    override val agentId: String, override val state: String, override val what: String? = null, override val step: String? = null,
    val lastUsed: String? = null, override val stopped: Boolean = false, override val why: String? = null,
) : OneScreen {
    init { id(agentId) }

    @Transient
    override val used: Instant? = lastUsed?.let(::instant)
}

@Serializable
class Screens(val live: List<ScreenRow>, val rest: List<ScreenRow>) { init { most(live, MOST); most(rest, MOST) } }

@Serializable
class ScreenDetail(
    override val agentId: String, override val state: String, override val what: String? = null, override val step: String? = null,
    val lastUsed: String? = null, override val stopped: Boolean = false, override val why: String? = null,
    /** The one work that is shown, and that Stop is for. */
    val run: String? = null, val title: String? = null,
    /** The number of the picture that is there now. */
    val seq: Long? = null, val width: Int? = null, val height: Int? = null,
    /** The oldest first. */
    val steps: List<Step> = emptyList(),
    val chat: Chat? = null, val taskId: String? = null,
    /** Null: it can only be stopped on the web. */
    val stop: Stop? = null,
) : OneScreen {
    init {
        listOfNotNull(agentId, run, taskId).forEach(::id)
        most(steps, 100)
        require(seq == null || seq >= 0) { "seq" }
        listOfNotNull(width, height).forEach { require(it > 0) { "size" } }
    }

    @Transient
    override val used: Instant? = lastUsed?.let(::instant)

    @Serializable
    class Step(val at: String, val words: String, val kind: String) {
        @Transient
        val then: Instant = instant(at)
    }

    @Serializable
    class Chat(val chatId: String, val messageId: String) { init { id(chatId); id(messageId) } }

    /** `next`: what its agent goes on with then. */
    @Serializable
    class Stop(val next: String? = null)
}

/** A picture and its number. */
class ScreenPicture(val seq: Long, val png: ByteArray)

@Serializable
internal class StopRequest(val key: String, val run: String)

/** `stopping`: it was asked for, and it hasn't ended yet. */
@Serializable
class Stopped(val state: String) { val isOver: Boolean get() = state == "stopped" }
