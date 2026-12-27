package app.score.companion.core.api

import kotlinx.serialization.Serializable

// Settings › Agents (decision 235): pause, resume, another model. The other side is `packages/contract/src/phone-agents.ts`.

/** A model of a connection. */
@Serializable
data class ModelChoice(val providerId: String, val model: String) { init { require(providerId.isNotEmpty() && model.isNotEmpty()) { "model" } } }

@Serializable
class AgentSettings(
    val id: String, val name: String, val role: String, val color: String, val shape: String,
    /** Paused by itself; that everyone is, `everyonePausedAt` says. As Score wrote it, for a press names it. */
    val pausedAt: String? = null,
    val runsOn: String,
    /** Only of an agent whose model this phone may change. */
    val model: ModelChoice? = null, val changedAt: String? = null,
) {
    init { id(id); pausedAt?.let(::instant); changedAt?.let(::instant) }
}

@Serializable
class AgentsSettings(val everyonePausedAt: String? = null, val items: List<AgentSettings> = emptyList()) {
    init { most(items, MOST); everyonePausedAt?.let(::instant) }

    fun find(agentId: String): AgentSettings? = items.find { it.id == agentId }
    fun isPaused(agent: AgentSettings): Boolean = everyonePausedAt != null || agent.pausedAt != null
    val paused: Int get() = items.count(::isPaused)
}

/** How it is after a press, and the tasks on the board that didn't follow. */
@Serializable
class AgentsActed(val agents: AgentsSettings, val left: List<Left> = emptyList()) {
    init { most(left, MOST) }

    @Serializable
    class Left(val agentId: String?, val name: String, val tasks: Int) {
        init { count(tasks) }

        internal val words: String get() = lineOf(name, 60).let { if (tasks == 0) it else "$tasks of ${if (agentId == null) "nobody’s" else it}" }
    }

    /** Whose couldn't be held, or let go; null: all of them followed. */
    fun leftWords(isPause: Boolean): String? = left.ifEmpty { null }?.let { all ->
        val names = all.take(3).joinToString(", ") { it.words } + if (all.size > 3) " and ${all.size - 3} more" else ""
        if (isPause) "Paused, but these tasks couldn’t be held: $names. Press “Pause again” here." else "Resumed, but these tasks are still held: $names. Pause and resume once more to free them."
    }
}

@Serializable
class AgentModels(val now: ModelChoice, val changedAt: String, val items: List<Item>, val more: Int = 0, val unread: List<String> = emptyList()) {
    init { most(items, MOST); most(unread, MOST); count(more); instant(changedAt) }

    @Serializable
    class Item(
        val providerId: String, val model: String, val label: String, val connection: String, val contextTokens: Long? = null, val price: String = "unknown", val fallback: Boolean = false,
    ) {
        val choice = ModelChoice(providerId, model)

        /** What there is to know before it is chosen. */
        fun about(): String = listOfNotNull(
            lineOf(connection, 60),
            contextTokens?.let { "takes ${tokens(it)} tokens at once" },
            when (price) { "free" -> "free"; "known" -> null; else -> "its cost will be “not known” in Reports" },
        ).joinToString(" · ")
    }
}
