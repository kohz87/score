package app.score.companion.model

import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.AgentsSettings
import app.score.companion.core.api.Report
import app.score.companion.core.api.Screens
import app.score.companion.core.net.Told

// The pages under You (decision 235), and what each of them reads of Score.

/** `KNOWLEDGE`, `THIS_PHONE`, `SCREENS`, `REPORTS` and `AGENTS` stand one level under You, the others under Agents or under Knowledge. */
enum class PageKind { THIS_PHONE, SCREENS, REPORTS, AGENTS, AGENT, MODEL, KNOWLEDGE, NOTE, QUICK_NOTE, MEMORY, VERSIONS, DELETED }

/** `about`: the range of Reports, the agent, or the note: its path, or on a new one what the phone calls it. */
data class Page(val kind: PageKind, val about: String = "") {
    /** Where Back leads; null: to You. */
    val above: Page? get() = when (kind) {
        PageKind.THIS_PHONE, PageKind.SCREENS, PageKind.REPORTS, PageKind.AGENTS, PageKind.KNOWLEDGE -> null
        PageKind.AGENT -> Page(PageKind.AGENTS)
        PageKind.MODEL -> Page(PageKind.AGENT, about)
        PageKind.NOTE, PageKind.QUICK_NOTE, PageKind.MEMORY, PageKind.DELETED -> Page(PageKind.KNOWLEDGE)
        PageKind.VERSIONS -> Page(PageKind.NOTE, about)
    }

    companion object {
        /** What You itself shows of Reports, and what opens first. */
        const val WEEK = "7d"
    }
}

/** One thing to read. */
sealed interface Look {
    data object Agents : Look
    data object Screens : Look
    data class Reports(val range: String) : Look
    data class Models(val agentId: String) : Look
}

/** What the page on the screen needs. A task, a chat or an agent's screen over it needs none of that; `Watching` reads the last. */
val Shown.looks: Set<Look> get() = if (at != At.YOU || chat != null || task != null || screen != null) emptySet() else when (page?.kind) {
    null -> setOf(Look.Agents, Look.Screens, Look.Reports(Page.WEEK))
    PageKind.THIS_PHONE -> emptySet()
    // `Notes` reads these.
    PageKind.KNOWLEDGE, PageKind.NOTE, PageKind.QUICK_NOTE, PageKind.MEMORY, PageKind.VERSIONS, PageKind.DELETED -> emptySet()
    PageKind.SCREENS -> setOf(Look.Screens)
    PageKind.REPORTS -> setOf(Look.Reports(page.about))
    PageKind.AGENTS, PageKind.AGENT -> setOf(Look.Agents)
    PageKind.MODEL -> setOf(Look.Agents, Look.Models(page.about))
}

/** What was read last. Each is read for itself, so what is wrong with one stands on its own page and is no trouble of the connection. */
data class UnderYou(
    val reports: Map<String, Report> = emptyMap(),
    val agents: AgentsSettings? = null,
    val models: Map<String, AgentModels> = emptyMap(),
    val troubles: Map<Look, String> = emptyMap(),
    /** Whose last Pause from here left tasks that weren't held; `ALL`: that of everyone. */
    val notHeld: Set<String> = emptySet(),
    val screens: Screens? = null,
) {
    companion object {
        /** No agent has this id. */
        const val ALL = ""
    }
}

internal const val OLDER = "Your Score is older than this app and can’t do this yet. Update Score, then look again."

/** Score says exactly this of a request it doesn't know; of an agent that is gone it says another sentence. */
internal fun wordsOf(told: Told.Trouble): String =
    if (told is Told.Refused && told.code == "not_found" && told.message == "Couldn’t find that.") OLDER else sentenceOf(told)

/** The answer as a change of what is shown. What was read before stays, whatever went wrong now. */
suspend fun Reading.look(what: Look, timezone: String): Told<UnderYou.() -> UnderYou> {
    fun <T> Told<T>.then(change: UnderYou.(T) -> UnderYou): Told<UnderYou.() -> UnderYou> = when (this) {
        is Told.Good -> Told.Good { change(value).run { copy(troubles = troubles - what) } }
        is Told.Refused, Told.NotUnderstood -> Told.Good { copy(troubles = troubles + (what to wordsOf(this@then as Told.Trouble))) }
        is Told.Trouble -> this
    }
    return when (what) {
        Look.Agents -> api.agentsSettings().then { copy(agents = it) }
        Look.Screens -> api.screens().then { copy(screens = it) }
        is Look.Reports -> api.report(what.range, timezone).then { copy(reports = reports + (what.range to it)) }
        is Look.Models -> api.models(what.agentId).then { copy(models = mapOf(what.agentId to it)) }
    }
}
