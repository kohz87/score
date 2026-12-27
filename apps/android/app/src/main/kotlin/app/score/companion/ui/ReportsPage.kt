package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Report
import app.score.companion.core.api.barMoney
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.money
import app.score.companion.core.api.pastWords
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Look
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import java.time.LocalDateTime
import java.time.ZoneId

private val RANGES = listOf("today" to "Today", Page.WEEK to "7 days", "4w" to "4 weeks")
private val IN_RANGE = mapOf("today" to "today", Page.WEEK to "in these 7 days", "4w" to "in these 4 weeks")

/** You › Reports: what was billed, what coding agents would have cost, who did what, and what went wrong. Score counted all of it. */
@Composable
fun ReportsPage(range: String, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) {
    PageBar("Reports", nav::back)
    Body {
        Segments(RANGES, range, { nav.page(Page(PageKind.REPORTS, it)) }, isEven = true)
        ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
        val report = inside.you.reports[range]
        val trouble = inside.you.troubles[Look.Reports(range)]
        if (trouble != null) NotRead(trouble, presses)
        if (report == null) {
            if (trouble == null) Empty(if (inside.connection is Connection.Here) "Score is counting…" else "No figures were read yet.")
            return@Body
        }
        if (trouble != null || inside.connection !is Connection.Here)
            Quiet("These figures are from ${pastWords(report.counted, now, ZoneId.systemDefault())}.", Modifier.padding(start = 4.dp, end = 4.dp, bottom = 12.dp))
        BilledCard(report)
        report.coding?.let { CodingCard(it) }
        Section("Work by agent")
        if (report.agents.isEmpty()) Empty("No agent worked ${IN_RANGE[range]}.") else Card(padding = RowsPadding) {
            for (one in report.agents) AgentRow(one, one === report.agents.last())
        }
        Section("Went wrong")
        WrongCard(report, inside, nav, now, IN_RANGE[range].orEmpty())
    }
}

/** What a page couldn't read, and another try. */
@Composable
internal fun NotRead(sentence: String, presses: Presses) = Card(Modifier.padding(bottom = 12.dp)) {
    Text(sentence, style = Type.body)
    Button("Try again", presses::again, Modifier.padding(top = 14.dp).fillMaxWidth())
}

@Composable
private fun BilledCard(report: Report) = Card(Modifier.padding(bottom = 12.dp)) {
    val billed = report.billed
    Quiet("Billed to your API keys")
    Text(billed.usd?.let(::money) ?: "Not known", Modifier.padding(vertical = 2.dp), style = Type.amount)
    val about = listOfNotNull("estimated".takeIf { billed.estimated && billed.usd != null }, billed.gap()).joinToString(" · ")
    if (about.isNotEmpty()) Quiet(about.replaceFirstChar(Char::uppercase))
    report.tokens?.let { Quiet(it.words()) }
    if (report.bars.isEmpty()) return@Card
    if (LocalDensity.current.fontScale < 1.3f) Bars(report.bars) else BarRows(report.bars)
    if (report.bars.any { it.some }) Quiet("Runs without a known cost are left out of the bars.", Modifier.padding(top = 10.dp))
}

private fun wordsOf(bar: Report.Bar) = when {
    bar.usd == null -> if (bar.some) "not known" else "nothing"
    else -> money(bar.usd!!) + if (bar.some) " and more that isn’t known" else ""
}

/** `.brs`. TalkBack reads all of it as one line. */
@Composable
private fun Bars(bars: List<Report.Bar>) {
    val most = bars.maxOf { it.usd ?: 0.0 }
    Row(
        Modifier.fillMaxWidth().padding(top = 16.dp).height(128.dp).clearAndSetSemantics { contentDescription = "Billed: " + bars.joinToString(", ") { "${it.label} ${wordsOf(it)}" } },
        Arrangement.spacedBy(8.dp), Alignment.Bottom,
    ) {
        for (bar in bars) {
            val isLast = bar === bars.last()
            val style = Type.tab.copy(fontWeight = if (isLast) FontWeight.SemiBold else FontWeight.Normal, textAlign = TextAlign.Center)
            val ink = if (isLast) colors.ink else colors.muted
            Column(Modifier.weight(1f), Arrangement.spacedBy(5.dp), Alignment.CenterHorizontally) {
                Text(bar.usd?.let(::barMoney) ?: if (bar.some) "?" else "0", color = ink, style = style, maxLines = 1, softWrap = false)
                val high = if (most > 0) (78 * (bar.usd ?: 0.0) / most).dp else 0.dp
                Box(Modifier.fillMaxWidth().height(maxOf(high, 2.dp)).clip(RoundedCornerShape(6.dp, 6.dp, 2.dp, 2.dp)).background(if (isLast) colors.violet else colors.raised))
                Text(bar.label, color = ink, style = style, maxLines = 1, softWrap = false)
            }
        }
    }
}

/** With large letters seven bars have no room for their words; rows have. */
@Composable
private fun BarRows(bars: List<Report.Bar>) = Column(Modifier.padding(top = 12.dp)) {
    for (bar in bars) Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), Arrangement.spacedBy(12.dp)) {
        Text(bar.label, color = colors.muted, style = Type.body)
        Text(wordsOf(bar), Modifier.weight(1f), style = Type.body, textAlign = TextAlign.End)
    }
}

/** A gauge, never money that was spent: it stands apart, and is added to nothing. */
@Composable
private fun CodingCard(coding: Report.Coding) = Card(Modifier.padding(bottom = 12.dp)) {
    BesideOrUnder(coding.words()) {
        Text("Coding agents", style = Type.card)
        Quiet("What it would cost at API prices. You pay your plan, not this amount.")
        coding.gap()?.let { Quiet(it) }
    }
}

/** An amount beside its words, and under them when the letters are large. */
@Composable
private fun BesideOrUnder(amount: String, words: @Composable () -> Unit) {
    if (LocalDensity.current.fontScale >= 1.3f) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { words(); Text(amount, style = Type.price) }
    else BoxWithConstraints {
        val widest = maxWidth * .45f
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { words() }
            Text(amount, Modifier.widthIn(max = widest), style = Type.price, textAlign = TextAlign.End)
        }
    }
}

@Composable
private fun AgentRow(one: Report.ByAgent, isLast: Boolean) = ListRow(isLast, Modifier.semantics(mergeDescendants = true) { }) {
    Face(Agent(one.id, one.name, "", one.color, one.shape, "idle", null), 30.dp)
    val spend = one.spend
    val done = if (one.finished == 0) "No task done" else "${things(one.finished, "task", "tasks")} done"
    TwoLines(lineOf(one.name, 80), listOfNotNull(done, "estimated".takeIf { spend?.estimated == true && spend.usd != null }, spend?.gap()).joinToString(" · "))
    Text(
        when { spend == null -> "subscription"; spend.usd == null -> "not known"; else -> money(spend.usd!!) },
        color = if (spend?.usd == null) colors.muted else colors.ink, style = if (spend?.usd == null) Type.muted else Type.body, textAlign = TextAlign.End,
    )
}

@Composable
private fun WrongCard(report: Report, inside: Inside, nav: Nav, now: LocalDateTime, inRange: String) = Card(padding = RowsPadding) {
    val (items, more) = report.wrong.run { items to more }
    if (items.isEmpty() && more == 0) ListRow(true) {
        SignIcon(Sign.CHECK, null)
        Text("Nothing went wrong $inRange", style = Type.body)
    }
    for (one in items) {
        val (task, chat) = one.taskId to one.chatId
        val go: (() -> Unit)? = when {
            task != null -> { { nav.task(task) } }
            chat != null -> { { nav.chatOfPage(ChatKey(chat, one.topicId)) } }
            else -> null
        }
        ListRow(one === items.last() && more == 0, if (go == null) Modifier.semantics(mergeDescendants = true) { } else Modifier.clickable(role = Role.Button, onClick = go)) {
            Face(inside.agents[one.agentId], 30.dp)
            val time = (if (one.count > 1) "${one.count} times, last " else "") + pastWords(one.happened, now, ZoneId.systemDefault())
            TwoLines(lineOf(one.title), listOfNotNull(one.why?.let { lineOf(it) }, time).joinToString(", ").replaceFirstChar(Char::uppercase))
            if (go != null) SignIcon(Sign.RIGHT, null, 18.dp, colors.muted)
        }
    }
    if (more > 0) ListRow(true) { Quiet("$more more on the web") }
}
