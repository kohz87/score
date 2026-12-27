package app.score.companion

import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.onNodeWithText
import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.AgentSettings
import app.score.companion.core.api.AgentsSettings
import app.score.companion.core.api.Device
import app.score.companion.core.api.ModelChoice
import app.score.companion.core.api.Report
import app.score.companion.core.api.Spend
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Look
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.UnderYou
import app.score.companion.ui.Nav
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import java.time.Instant

/** What stands under You, with the figures of the mock-up. */
object MadeUpYou {
    const val AT = "2026-12-25T19:41:00Z"
    private fun by(id: String, finished: Int, spend: Spend?) = MadeUp.inside.agents.getValue(id).run { Report.ByAgent(id, name, color, shape, finished, spend) }
    private fun wrong(id: String, title: String, why: String?, at: String, agentId: String, count: Int = 1, taskId: String? = null, chatId: String? = null) = Report.Wrong.Item(id, title, why, at, agentId, count, taskId, chatId, chatId?.let { "t" })
    val report = Report(
        "7d", AT, Spend(2.57), Report.Tokens(3_100_000, 214_000, false),
        listOf("Sat" to 0.42, "Sun" to 0.0, "Mon" to 0.31, "Tue" to 0.66, "Wed" to 0.28, "Thu" to 0.52, "Fri" to 0.38).map { (day, usd) -> Report.Bar(day, usd, false) },
        Report.Coding(14.2), listOf(by("lead", 5, Spend(1.02)), by("designer", 4, Spend(0.94)), by("reviewer", 7, Spend(0.61)), by("builder", 9, null)),
        Report.Wrong(listOf(
            wrong("w1", "Compare three hosting plans", "Stopped at the time limit", "2026-12-23T14:10:00Z", "builder", taskId = "t2"),
            wrong("w2", "Morning numbers", "The page wasn’t reached", "2026-12-22T07:00:00Z", "lead", 3, chatId = "r1"),
            wrong("w3", "Tidy the old notes", null, "2026-12-21T09:30:00Z", "reviewer"),
        ), 3),
    )
    /** Hardly anything of it is known. */
    val partly = Report(
        "7d", AT, Spend(null, unknownRuns = 4, counted = true, openRuns = 1), Report.Tokens(940, 12, true),
        listOf("Sat" to null, "Sun" to 0.0, "Mon" to 12.4, "Tue" to 1_204.5, "Wed" to null, "Thu" to 0.004, "Fri" to 3.0).map { (day, usd) -> Report.Bar(day, usd, usd == null || usd > 1_000) },
        Report.Coding(null, noPriceRuns = 2, notCounted = 1), listOf(by("lead", 1, Spend(0.4, estimated = true, unknownRuns = 2, counted = false)), by("reviewer", 0, Spend(null, unknownRuns = 3))), Report.Wrong(emptyList()),
    )
    val quiet = Report("today", AT, Spend(0.0), null, emptyList(), null, emptyList(), Report.Wrong(emptyList()))

    val now = ModelChoice("one", "claude-sonnet-5-6")
    private val runsOn = mapOf("lead" to "Claude Sonnet 5.6", "builder" to "Claude Code, its own model", "reviewer" to "GPT-5.6", "designer" to "Gemini 3.6 Flash")
    fun agents(vararg paused: String, everyone: Boolean = false) = AgentsSettings(
        AT.takeIf { everyone },
        MadeUp.inside.agents.values.map { AgentSettings(it.id, it.name, it.role, it.color, it.shape, AT.takeIf { _ -> it.id in paused }, runsOn.getValue(it.id), now.takeIf { _ -> it.id != "builder" }, AT) },
    )
    fun item(name: String, label: String, tokens: Long?, price: String = "known", fallback: Boolean = false, of: String = "One") = AgentModels.Item(of.lowercase(), name, label, of, tokens, price, fallback)
    val models = AgentModels(now, AT, listOf(
        item("claude-sonnet-5-6", "Claude Sonnet 5.6", 1_000_000), item("claude-haiku-5", "Claude Haiku 5", 200_000), item("claude-opus-5-6", "Claude Opus 5.6", 1_000_000, fallback = true),
        item("gemini-3.6-flash", "Gemini 3.6 Flash", 1_000_000, of = "Google"), item("qwen-local", "qwen-local", null, "free", of = "This computer"), item("new-model", "new-model", 128_000, "unknown", of = "Other"),
    ), 12, listOf("Far away"))
    val many = AgentModels(now, AT, List(300) { item("model-$it", "Model $it", 8_000L + it) })

    val you = UnderYou(mapOf(Page.WEEK to report), agents(), mapOf("lead" to models))
    val inside = MadeUp.inside.copy(you = you)
    fun of(change: UnderYou.() -> UnderYou): Inside = inside.copy(you = you.change())
    val offline = Connection.NotReached(Instant.parse("2026-12-25T19:43:00Z"), Failure(Why.NO_ANSWER, "C"))
    val noKey: Device = MadeUp.inside.device!!.run { Device(id, name, linkedAt, false, settings) }
    fun nav(kind: PageKind, about: String = "", sheet: SheetKind? = null) = Nav(Tab.YOU, sheet = sheet, page = Page(kind, about))
}

private fun screen(kind: PageKind, about: String = "", inside: Inside = MadeUpYou.inside, sheet: SheetKind? = null, end: String? = null) =
    TaskScreen({ MadeUpYou.nav(kind, about, sheet) }, inside) {
        if (end != null) if (kind == PageKind.MODEL) onNode(hasScrollAction()).performScrollToNode(hasText(end, substring = true)) else onNodeWithText(end, substring = true).performScrollTo()
    }

val youScreens: Map<String, TaskScreen> = mapOf(
    "you" to TaskScreen({ Nav(Tab.YOU) }, MadeUpYou.inside),
    "you-paused" to TaskScreen({ Nav(Tab.YOU) }, MadeUpYou.of { copy(agents = MadeUpYou.agents("lead", "builder")) }),
    "you-new" to TaskScreen({ Nav(Tab.YOU) }),
    "you-offline" to TaskScreen({ Nav(Tab.YOU) }, MadeUpYou.inside.copy(connection = MadeUpYou.offline)),
    "this-phone" to screen(PageKind.THIS_PHONE), "this-phone-end" to screen(PageKind.THIS_PHONE, end = "Licences"),
    "reports" to screen(PageKind.REPORTS, Page.WEEK), "reports-end" to screen(PageKind.REPORTS, Page.WEEK, end = "3 more on the web"),
    "reports-partly" to screen(PageKind.REPORTS, Page.WEEK, MadeUpYou.of { copy(reports = mapOf(Page.WEEK to MadeUpYou.partly)) }),
    "reports-empty" to screen(PageKind.REPORTS, "today", MadeUpYou.of { copy(reports = mapOf("today" to MadeUpYou.quiet)) }),
    "reports-reading" to screen(PageKind.REPORTS, "4w"),
    "reports-old" to screen(PageKind.REPORTS, Page.WEEK, MadeUpYou.inside.copy(connection = MadeUpYou.offline)),
    "reports-older-score" to screen(PageKind.REPORTS, "4w", MadeUpYou.of { copy(troubles = mapOf(Look.Reports("4w") to "Your Score is older than this app and can’t do this yet. Update Score, then look again.")) }),
    "agents" to screen(PageKind.AGENTS), "agents-some" to screen(PageKind.AGENTS, inside = MadeUpYou.of { copy(agents = MadeUpYou.agents("lead", "builder")) }),
    "agents-all" to screen(PageKind.AGENTS, inside = MadeUpYou.of { copy(agents = MadeUpYou.agents(everyone = true)) }),
    "agents-no-key" to screen(PageKind.AGENTS, inside = MadeUpYou.of { copy(agents = MadeUpYou.agents(everyone = true)) }.copy(device = MadeUpYou.noKey)),
    "agents-ask" to screen(PageKind.AGENTS, sheet = SheetKind.PAUSE_ALL),
    "agent" to screen(PageKind.AGENT, "lead"), "agent-paused" to screen(PageKind.AGENT, "lead", MadeUpYou.of { copy(agents = MadeUpYou.agents("lead")) }),
    "agent-coding" to screen(PageKind.AGENT, "builder"), "agent-everyone" to screen(PageKind.AGENT, "lead", MadeUpYou.of { copy(agents = MadeUpYou.agents(everyone = true)) }),
    "model" to screen(PageKind.MODEL, "lead"), "model-many" to screen(PageKind.MODEL, "lead", MadeUpYou.of { copy(models = mapOf("lead" to MadeUpYou.many)) }),
    "model-end" to screen(PageKind.MODEL, "lead", end = "It counts from"),
)
