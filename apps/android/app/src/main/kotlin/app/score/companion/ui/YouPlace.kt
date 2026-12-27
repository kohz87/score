package app.score.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Report
import app.score.companion.core.api.money
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Look
import app.score.companion.model.Notes
import app.score.companion.model.OLDER
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.ui.screen.screensLine

/** You: the ways to what stands under it, one line each, and the line on the link. */
@Composable
fun YouPlace(inside: Inside, presses: Presses, nav: Nav) {
    TopBar("You", inside.home?.waiting ?: 0, { nav.over(SheetKind.NEEDS) })
    Body {
        val here = inside.connection as? Connection.Here
        if (here == null) ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
        Card(Modifier.padding(bottom = 12.dp), padding = RowsPadding) {
            WayRow(Sign.BOOK, "Knowledge", knowledgeLine(inside, presses.notes)) { nav.page(Page(PageKind.KNOWLEDGE)) }
            WayRow(Sign.SCREEN, "Screens", screensLine(inside)) { nav.page(Page(PageKind.SCREENS)) }
            WayRow(Sign.BARS, "Reports", reportsLine(inside), isLast = true) { nav.page(Page(PageKind.REPORTS, Page.WEEK)) }
        }
        Section("Settings", top = 8.dp)
        Card(Modifier.padding(bottom = 12.dp), padding = RowsPadding) {
            WayRow(Sign.TEAM, "Agents", agentsLine(inside)) { nav.page(Page(PageKind.AGENTS)) }
            WayRow(Sign.PHONE, "This phone", if (inside.newest == null) "Notifications, quiet hours, lock" else "A newer Score app is ready", isLast = true) { nav.page(Page(PageKind.THIS_PHONE)) }
        }
        if (here != null) LinkedCard(here.place, inside)
    }
}

@Composable
private fun WayRow(sign: Sign, title: String, under: String, isLast: Boolean = false, onClick: () -> Unit) =
    ListRow(isLast, Modifier.clickable(role = Role.Button, onClick = onClick)) {
        SignIcon(sign, null)
        TwoLines(title, under)
        SignIcon(Sign.RIGHT, null, 18.dp, colors.muted)
    }

private fun knowledgeLine(inside: Inside, notes: Notes): String = when {
    inside.cantReadNotes -> "This phone can’t read what you wrote on notes"
    notes.saving.waiting.isNotEmpty() -> notes.saving.waiting.size.let { if (it == 1) "1 note isn’t saved yet" else "$it notes aren’t saved yet" }
    notes.all == null && notes.trouble == OLDER -> "This needs a newer Score"
    else -> "Notes, and what agents remember"
}

private fun reportsLine(inside: Inside): String = inside.you.run {
    val isOld = Look.Reports(Page.WEEK) in troubles
    reports[Page.WEEK]?.let { weekWords(it) + if (isOld) ", read earlier" else "" } ?: if (isOld) "Not read" else "What was spent, done, and went wrong"
}

private fun weekWords(report: Report): String {
    val spent = when (val usd = report.billed.usd) { null -> "Cost not known"; else -> "${money(usd)} in 7 days${if (report.billed.gap() == null) "" else ", not all known"}" }
    val wrong = report.wrong.run { items.size + more }
    return "$spent, ${if (wrong == 0) "no problems" else things(wrong, "problem", "problems")}"
}

private fun agentsLine(inside: Inside): String = when (val paused = inside.you.agents?.paused ?: 0) {
    0 -> "Pause, resume, model"
    else -> if (inside.you.agents?.everyonePausedAt != null) "Everyone is paused" else "$paused paused"
}
