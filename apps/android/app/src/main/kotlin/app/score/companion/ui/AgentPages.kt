package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.AgentSettings
import app.score.companion.core.api.lineOf
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Look
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Settling
import app.score.companion.model.UnderYou

// You › Agents: pause, resume, another model. Nothing here opens up more than an agent may already.

private fun faceOf(one: AgentSettings) = Agent(one.id, one.name, one.role, one.color, one.shape, "idle", null)
private const val ONE_MOMENT = "One moment…"

/** What stands over each of these pages while its agents aren't read, or not anew. */
@Composable
private fun Above(what: Look, isThere: Boolean, inside: Inside, presses: Presses, nav: Nav, reading: String) {
    ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
    val trouble = inside.you.troubles[what]
    if (trouble != null) NotRead(trouble, presses) else if (!isThere) Empty(if (inside.connection is Connection.Here) reading else "Nothing was read yet.")
}

/** This phone has no second key, so it can only pause. */
@Composable
private fun OnlyPause(inside: Inside) {
    if (inside.device?.approves == false) Quiet(Settling.NO_KEY, Modifier.padding(start = 4.dp, end = 4.dp, bottom = 12.dp))
}

@Composable
fun AgentsPage(inside: Inside, presses: Presses, nav: Nav) {
    val all = inside.you.agents
    val under = all?.run {
        when {
            items.isEmpty() -> null
            everyonePausedAt != null -> "Everyone is paused"
            paused > 0 -> "$paused of ${items.size} paused"
            items.size == 1 -> "It may work"
            else -> "All ${items.size} may work"
        }
    }
    PageBar("Agents", nav::back, under = under)
    Body {
        Above(Look.Agents, all != null, inside, presses, nav, "Asking Score…")
        if (all == null) return@Body
        if (all.items.isEmpty()) Empty("No agents yet. They are made on the web.")
        else Card(Modifier.padding(bottom = 12.dp), padding = RowsPadding) {
            for (one in all.items) ListRow(one === all.items.last(), Modifier.clickable(role = Role.Button) { nav.page(Page(PageKind.AGENT, one.id)) }) {
                Face(faceOf(one), 38.dp)
                val chip: (@Composable () -> Unit)? = when {
                    all.isPaused(one) -> { { Chip("Paused", Tone.YOU) } }
                    inside.agents[one.id]?.state == "working" -> { { Chip("Working", Tone.OK) } }
                    else -> null
                }
                // Beside it, large letters would leave the name no room.
                val isUnder = chip != null && LocalDensity.current.fontScale >= 1.3f
                Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                    Row { TwoLines(lineOf(one.name, 80), lineOf(one.runsOn, 80)) }
                    if (isUnder) chip()
                }
                if (!isUnder) chip?.invoke()
                SignIcon(Sign.RIGHT, null, 18.dp, colors.muted)
            }
        }
        val isBusy = Settling.isBusy(inside)
        if (all.everyonePausedAt == null) Button(if (isBusy) ONE_MOMENT else "Pause all agents", { nav.over(SheetKind.PAUSE_ALL) }, Modifier.fillMaxWidth(), isOn = !isBusy)
        else {
            if (UnderYou.ALL in inside.you.notHeld) NotHeld(isBusy, presses::pauseAll)
            Quiet("Running tasks finish their current step. Everything else waits until you resume, and apps ask no model.", Modifier.padding(start = 4.dp, end = 4.dp, bottom = 12.dp))
            Button(if (isBusy) ONE_MOMENT else "Resume all", presses::resumeAll, Modifier.fillMaxWidth(), ButtonLook.INK, isOn = !isBusy && inside.device?.approves != false)
        }
        Column(Modifier.padding(top = 18.dp)) {
            OnlyPause(inside)
            Row(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(10.dp)) {
                SignIcon(Sign.LOCK, null, 20.dp, colors.muted)
                Quiet("Keys, permissions, connectors and new agents are set on the web only.", Modifier.weight(1f))
            }
        }
    }
}

/** Pressed once more, Score holds what it couldn't hold before. */
@Composable
private fun NotHeld(isBusy: Boolean, again: () -> Unit) = Card(Modifier.padding(bottom = 12.dp)) {
    Text("Some tasks couldn’t be held.", style = Type.body)
    Button(if (isBusy) ONE_MOMENT else "Pause again", again, Modifier.padding(top = 14.dp).fillMaxWidth(), isOn = !isBusy)
}

@Composable
fun PauseAllSheet(presses: Presses, onClose: () -> Unit) = Sheet("Pause all agents?", onClose) {
    Text(
        "Running tasks finish their current step. Tasks that haven’t begun, repeating work and agents made later wait until you resume, and apps ask no model.",
        Modifier.padding(horizontal = 4.dp), color = colors.muted, style = Type.body,
    )
    Row(Modifier.fillMaxWidth().padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
        Button("Not now", onClose, Modifier.weight(1f))
        Button("Pause all", { onClose(); presses.pauseAll() }, Modifier.weight(1f), ButtonLook.INK)
    }
}

@Composable
fun AgentPage(agentId: String, inside: Inside, presses: Presses, nav: Nav) {
    val all = inside.you.agents
    val one = all?.find(agentId)
    PageBar(lineOf(one?.name ?: inside.agents[agentId]?.name ?: "Agent", 80), nav::back, under = one?.role?.let { lineOf(it, 120) }?.ifEmpty { null })
    Body {
        Above(Look.Agents, all != null, inside, presses, nav, "Asking Score…")
        if (all != null && one == null) Empty("Score has this agent no more.")
        if (all == null || one == null) return@Body
        val isPaused = all.isPaused(one)
        Column(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 22.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            Face(faceOf(one), 84.dp)
            if (isPaused) Chip("Paused, starts nothing new", Tone.YOU) else Chip("May work", Tone.OK)
        }
        if (one.pausedAt != null && all.everyonePausedAt == null && agentId in inside.you.notHeld) NotHeld(Settling.isBusy(inside)) { presses.pause(agentId) }
        Card(Modifier.padding(bottom = 12.dp), padding = RowsPadding) {
            val name = lineOf(one.name, 60)
            if (all.everyonePausedAt != null) PressRow("Everyone is paused", "Resume all under Agents", Sign.RIGHT) { nav.back() }
            else SwitchRow("Pause $name", if (Settling.isBusy(inside)) ONE_MOMENT else "A running task finishes its current step", one.pausedAt != null, false) { on -> if (on) presses.pause(agentId) else presses.resume(agentId) }
            val model = lineOf(one.runsOn, 120)
            if (one.model == null) ListRow(false) { TwoLines("Model", model) } else PressRow("Model", model, Sign.RIGHT) { nav.page(Page(PageKind.MODEL, agentId)) }
            PressRow("What it remembers", presses.notes.all?.memory?.find { it.agentId == agentId }?.let { things(it.count, "memory", "memories") } ?: "Look, correct, forget", Sign.RIGHT, isLast = true) { nav.page(Page(PageKind.MEMORY, agentId)) }
        }
        OnlyPause(inside)
    }
}

/** So many can be looked through; with more of them a box to search in stands above. */
private const val FEW = 12

@Composable
fun ModelPage(agentId: String, inside: Inside, presses: Presses, nav: Nav) {
    val one = inside.you.agents?.find(agentId)
    val models = inside.you.models[agentId]
    val words = rememberTextFieldState()
    PageBar("Model of ${lineOf(one?.name ?: inside.agents[agentId]?.name ?: "the agent", 60)}", nav::back)
    val asked = words.text.trim().split(' ').filter(String::isNotEmpty)
    val shown = remember(models, asked) { models?.items.orEmpty().filter { item -> asked.all { "${item.label} ${item.model} ${item.connection}".contains(it, ignoreCase = true) } } }
    val now = one?.model
    LazyColumn(
        Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)).selectableGroup(),
        contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 26.dp),
    ) {
        item("above") { Column { Above(Look.Models(agentId), models != null, inside, presses, nav, "Asking for the models…") } }
        if (models == null) return@LazyColumn
        if (one != null && now == null) item("own") { Empty("Its model is set in its own program, not in Score.") }
        if (models.items.size > FEW) item("search") { Field(words, "Find a model", Modifier.fillMaxWidth().padding(bottom = 12.dp), "Find a model", most = 1) }
        itemsIndexed(shown, { _, it -> "${it.providerId}\n${it.model}" }) { n, item ->
            Box(Modifier.partOfCard(n == 0, n == shown.lastIndex).padding(RowsPadding)) { ModelRow(item, item.choice == now, n == shown.lastIndex, !Settling.isBusy(inside) && inside.device?.approves != false) { presses.model(agentId, item) } }
        }
        item("below") {
            Column(Modifier.padding(horizontal = 4.dp, vertical = 14.dp), Arrangement.spacedBy(8.dp)) {
                if (shown.isEmpty()) Quiet(if (asked.isEmpty()) "Score has no model for it that can answer now." else "No model with these words.")
                Quiet("It counts from the next answer on.")
                if (now != null && models.items.none { it.choice == now }) Quiet("Now: ${lineOf(one.runsOn, 120)}. It isn’t in this list.")
                for (name in models.unread.take(5)) Quiet("The models of ${lineOf(name, 60)} didn’t come. Try again later, or look on the web.")
                if (models.more > 0) Quiet("${models.more} more on the web.")
                OnlyPause(inside)
            }
        }
    }
}

@Composable
private fun ModelRow(item: AgentModels.Item, isOn: Boolean, isLast: Boolean, canPress: Boolean, onClick: () -> Unit) =
    ListRow(isLast, Modifier.selectable(isOn, canPress && !item.fallback, Role.RadioButton, onClick = onClick)) {
        Box(
            Modifier.size(24.dp).clip(CircleShape).background(if (isOn) colors.violet else Color.Transparent).border(2.dp, if (isOn) colors.violet else colors.muted, CircleShape),
            Alignment.Center,
        ) { if (isOn) SignIcon(Sign.CHECK, null, 16.dp, Color.White) }
        val isWaiting = item.fallback && !isOn
        TwoLines(lineOf(item.label, 120), if (isWaiting) "Used when its first model fails, so it can’t be the first too" else item.about(), if (isWaiting) colors.muted else colors.ink)
    }
