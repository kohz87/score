package app.score.companion.ui.screen

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.OneScreen
import app.score.companion.core.api.ScreenRow
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.pastWords
import app.score.companion.core.screen.Spot
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Look
import app.score.companion.model.OLDER
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.ui.Body
import app.score.companion.ui.Card
import app.score.companion.ui.ConnectionStrip
import app.score.companion.ui.Empty
import app.score.companion.ui.Face
import app.score.companion.ui.ListRow
import app.score.companion.ui.Nav
import app.score.companion.ui.NotRead
import app.score.companion.ui.PageBar
import app.score.companion.ui.Presses
import app.score.companion.ui.RowsPadding
import app.score.companion.ui.Section
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Small
import app.score.companion.ui.TwoLines
import app.score.companion.ui.Type
import app.score.companion.ui.clock
import app.score.companion.ui.colors
import app.score.companion.ui.nameOf
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId

/** On You: how many can be watched now. */
internal fun screensLine(inside: Inside): String {
    if (inside.you.troubles[Look.Screens] == OLDER) return "This needs a newer Score"
    val live = inside.you.screens?.live ?: return "What your agents do on theirs"
    val shown = live.count { it.isLive }
    return if (shown > 0) "$shown live now" else if (live.isNotEmpty()) "${live.size} in use" else "Nobody works on one now"
}

/** "today, 18:36", "yesterday, 09:12": the clock as it stands beside each step. */
private fun dayAndClock(at: Instant, now: LocalDateTime) =
    pastWords(at, now, ZoneId.systemDefault()).substringBeforeLast(' ').replaceFirst(Regex("^(today|yesterday)$"), "$1,") + " " + clock(at)

/** "Last used today, 18:36" */
internal fun lastUsed(row: OneScreen, now: LocalDateTime): String = when {
    row.stopped -> "You stopped it just now"
    row.used == null -> "Not used yet"
    else -> "Last used " + dayAndClock(row.used!!, now)
}

/** You › Screens: every agent's screen, those that somebody works on first. */
@Composable
fun ScreensPlace(inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) {
    PageBar("Screens", nav::back)
    Body {
        ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
        val (all, trouble) = inside.you.screens to inside.you.troubles[Look.Screens]
        if (trouble != null) NotRead(trouble, presses)
        if (all == null) {
            if (trouble == null) Empty(if (inside.connection is Connection.Here) "Asking Score…" else "Nothing was read yet.")
            return@Body
        }
        if (all.live.isEmpty() && all.rest.isEmpty()) return@Body Empty("No agent has a screen of its own. You turn one on in Score on the web, at the agent.")
        // As on You: one that somebody has taken over, or that only starts, can't be watched.
        if (all.live.isNotEmpty()) Section(if (all.live.all { nowOf(it, presses).isLive }) "Live now" else "In use", top = 4.dp)
        for (row in all.live) LiveCard(row, inside, presses, nav)
        if (all.rest.isNotEmpty()) {
            Section("Not in use", top = if (all.live.isEmpty()) 4.dp else 20.dp)
            Card(padding = RowsPadding) {
                for (row in all.rest) ListRow(row === all.rest.last(), Modifier.semantics(mergeDescendants = true) { }) {
                    val agent = inside.agents[row.agentId]
                    Face(agent, 30.dp)
                    TwoLines(nameOf(agent), listOfNotNull(lastUsed(row, now), row.why?.let { lineOf(it, 300) }).joinToString("\n"))
                }
            }
        }
    }
}

/** Its own page is read more often than the list. */
private fun nowOf(row: ScreenRow, presses: Presses): OneScreen = presses.watched(row.agentId).detail ?: row

@Composable
private fun LiveCard(row: ScreenRow, inside: Inside, presses: Presses, nav: Nav) =
    Card(Modifier.padding(bottom = 12.dp), padding = PaddingValues(12.dp), onClick = { nav.watch(row.agentId) }) {
        val watched = presses.watched(row.agentId)
        val one = nowOf(row, presses)
        // One that somebody took over is asked for too: nothing else says when they give it back.
        val isLive = one.isLive
        if (isLive) LivePicture(row.agentId, inside, presses, Modifier.fillMaxWidth(), Spot.CARD, isCovered = nav.sheet != null, words = "")
        Row(
            (if (isLive) Modifier else Modifier.watching(row.agentId, Spot.CARD, nav.sheet != null, presses)).padding(start = 8.dp, top = if (isLive) 12.dp else 4.dp, end = 4.dp, bottom = 4.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            val agent = inside.agents[row.agentId]
            Face(agent, 30.dp)
            TwoLines(nameOf(agent), (one.why ?: one.step ?: one.what)?.let { lineOf(it, 200) })
            LiveMark(watched)
        }
    }

/** On Home, between the day and the conversation: there only while an agent works on a screen. */
@Composable
internal fun ScreenOnHome(inside: Inside, presses: Presses, nav: Nav) = Column(Modifier.padding(top = 12.dp)) {
    val screen = inside.home?.screen ?: return@Column
    Card(padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), onClick = { nav.watch(screen.agentId) }) {
        val watched = presses.watched(screen.agentId)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            // Its own picture says nothing more than the words beside it.
            LivePicture(screen.agentId, inside, presses, Modifier.width(84.dp), Spot.CARD, isCovered = nav.sheet != null, round = 8.dp)
            Column(Modifier.weight(1f)) {
                Text(screenOf(screen.agentId, inside), style = Type.strong)
                LiveMark(watched)
            }
            SignIcon(Sign.RIGHT, null, 18.dp)
        }
    }
    if (screen.more > 0) Small("and ${screen.more} more", { nav.page(Page(PageKind.SCREENS)) })
}

/** In a chat and on a task, while the work goes on. */
@Composable
internal fun WatchLine(agentId: String, inside: Inside, nav: Nav, modifier: Modifier = Modifier) = Box(modifier) {
    val isLarge = LocalDensity.current.fontScale >= 1.3f
    Row(
        Modifier.clickable(role = Role.Button) { nav.watch(agentId) }.heightIn(min = 48.dp).padding(horizontal = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        if (!isLarge) SignIcon(Sign.SCREEN, null, 18.dp, colors.violetInk)
        Text("Watch ${screenOf(agentId, inside)}", Modifier.weight(1f, fill = false), color = colors.violetInk, style = Type.strong)
        SignIcon(Sign.RIGHT, null, 14.dp, colors.violetInk)
    }
}
