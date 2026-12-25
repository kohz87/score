package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.Message
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.Part
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.UnknownPart
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.Inside
import java.time.LocalDateTime
import java.time.ZoneId

fun greeting(hour: Int): String = when (hour) {
    in 5..11 -> "Good morning"
    in 12..17 -> "Good afternoon"
    else -> "Good evening"
}

fun things(n: Int, one: String, many: String): String = if (n == 1) "1 $one" else "$n $many"

/** Home, first form: how it stands, and the last words of the main agent's chat. Writing comes with part A2. */
@Composable
fun HomePlace(inside: Inside, presses: Presses, onBell: () -> Unit, now: LocalDateTime, onTasks: () -> Unit) {
    val home = inside.home
    val agent = home?.main?.let { inside.agents[it.agentId] }
    val name = agent?.let { lineOf(it.name, 60) } ?: "Home"
    TopBar(name, home?.waiting ?: 0, onBell, agent, agent?.let { "Your main agent · ${stateOf(it)}" })
    Body {
        ConnectionStrip(inside, presses)
        if (home == null) return@Body
        val today = inside.tasks.orEmpty().count { it.column == "done" && it.changed.atZone(ZoneId.systemDefault()).toLocalDate() == now.toLocalDate() }
        var isOpen by rememberSaveable { mutableStateOf(true) }
        Card {
            Row(
                Modifier.fillMaxWidth().clickable(onClickLabel = if (isOpen) "Fold" else "Open", role = Role.Button) { isOpen = !isOpen }
                    .semantics { stateDescription = if (isOpen) "Open" else "Folded" },
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
            ) {
                Text(greeting(now.hour), Modifier.weight(1f).semantics { heading() }, style = Type.card)
                // The press says it already.
                Text(if (isOpen) "Fold" else "Open", Modifier.clearAndSetSemantics { }, color = colors.muted, style = Type.muted)
            }
            if (!isOpen) return@Card
            Line(Sign.BELL, if (home.waiting == 0) "Nothing needs you" else things(home.waiting, "thing needs you", "things need you"), onBell)
            Line(Sign.CLOCK, if (home.working == 0) "No agent is working" else things(home.working, "agent is working", "agents are working"), null)
            Line(Sign.CHECK, things(today, "task finished today", "tasks finished today"), onTasks, isLast = true)
        }
        if (home.main == null) Empty("Score has no main agent yet. Choose one there, on Home.")
        Column(Modifier.padding(top = 20.dp), Arrangement.spacedBy(16.dp)) {
            for (message in inside.messages) if (message.parts.isNotEmpty()) Said(message, inside.agents)
        }
    }
}

@Composable
private fun Line(sign: Sign, words: String, onClick: (() -> Unit)?, isLast: Boolean = false) =
    ListRow(isLast, if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick)) {
        SignIcon(sign, null)
        TwoLines(words, null)
        if (onClick != null) SignIcon(Sign.RIGHT, null, 18.dp, colors.muted)
    }

fun stateOf(agent: Agent): String = when (agent.state) {
    "working" -> "working"
    "waiting" -> "waits for you"
    "paused" -> "paused"
    "offline" -> "offline"
    // `idle`, `up-next`, and whatever a newer Score may add.
    else -> "ready"
}

/** `.u` for the person's own words, `.a` for an agent's. */
@Composable
private fun Said(message: Message, agents: Map<String, Agent>) {
    if (message.agentId == null) {
        Box(Modifier.fillMaxWidth(), Alignment.CenterEnd) {
            Column(
                Modifier.padding(start = 56.dp).background(colors.violetGround, RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp))
                    .padding(horizontal = 14.dp, vertical = 10.dp).semantics(mergeDescendants = true) { },
            ) { message.parts.forEach { PartOf(it) } }
        }
    } else {
        val agent = agents[message.agentId]
        Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { }, Arrangement.spacedBy(10.dp)) {
            Face(agent, 30.dp)
            Column(Modifier.weight(1f)) {
                Text(lineOf(agent?.name ?: "An agent", 60), style = Type.writer)
                message.parts.forEach { PartOf(it) }
                if (message.writing) Text("is writing…", color = colors.muted, style = Type.muted)
            }
        }
    }
}

@Composable
private fun PartOf(part: Part) = when (part) {
    is TextPart -> Text(textOf(part.text), style = Type.body)
    is StepsPart -> Quiet(things(part.count, "step", "steps"))
    is FilePart -> Row(Modifier.padding(vertical = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        SignIcon(Sign.FILE, null, 18.dp, colors.muted)
        Quiet(lineOf(part.name))
    }
    is OtherPart -> Quiet(lineOf(part.text))
    is UnknownPart -> Quiet("Open Score for this")
}

@Composable
private fun Quiet(words: String) = Text(words, color = colors.muted, style = Type.muted)
