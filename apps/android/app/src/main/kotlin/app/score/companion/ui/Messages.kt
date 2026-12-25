package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.ApprovalPart
import app.score.companion.core.api.Agent
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.Message
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.UnknownPart
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.talk.Letter
import app.score.companion.model.FileAt
import app.score.companion.model.Inside

/** What the messages of one chat need besides themselves. */
class ChatWorld(val chatId: String, val inside: Inside, val presses: ChatPresses, val nav: Nav) {
    val link: (String) -> Unit = { nav.over(SheetKind.LINK, it) }
}

fun nameOf(agent: Agent?): String = lineOf(agent?.name ?: "An agent", 60)

/** `.u` for the person's own words, `.a` for an agent's. */
@Composable
fun Said(message: Message, world: ChatWorld) {
    if (message.agentId == null) Own {
        for (part in message.parts) if (part is TextPart) SelectionContainer { Text(textOf(part.text, LONGEST_OWN), style = Type.body) }
        Others(message, world)
    } else {
        val agent = world.inside.agents[message.agentId]
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
            Face(agent, 30.dp)
            Column(Modifier.weight(1f)) {
                Text(nameOf(agent), style = Type.writer)
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (part in message.parts) when (part) {
                        is TextPart -> if (part.text.isNotBlank()) {
                            // Words of somebody outside must never look like the agent's own.
                            if (part.fromOthers) Quiet("Written by somebody else:")
                            Words(part.text, world.link)
                        }
                        is StepsPart -> Steps(message.id, part)
                        else -> Unit
                    }
                    Others(message, world)
                    if (message.writing) Writing("is writing…") { world.presses.stop(world.chatId, message.id) }
                }
            }
        }
    }
}

private const val LONGEST_OWN = 20_000

/** Everything that isn't words or steps. */
@Composable
private fun Others(message: Message, world: ChatWorld) {
    val files = message.parts.filterIsInstance<FilePart>()
    val (pictures, others) = files.partition { it.image }
    if (pictures.isNotEmpty()) Pictures(pictures.map { FileAt(world.chatId, message.id, it) }, world)
    for (file in others) FileRow(FileAt(world.chatId, message.id, file), file.size, world.presses)
    for (part in message.parts) when (part) {
        is ApprovalPart -> if (world.inside.waiting.any { it.id == part.id }) Asked(world) else Quiet("Asked for your yes. It was answered.")
        is OtherPart -> Quiet(textOf(part.text, 600))
        is UnknownPart -> Quiet("Open Score for this")
        else -> Unit
    }
}

/** An approval in the chat: what it is about stands behind the bell. */
@Composable
private fun Asked(world: ChatWorld) = Card(waits = true, onClick = { world.nav.over(SheetKind.NEEDS) }) {
    Text("This needs your yes", style = Type.card)
    Quiet("Press to read it. Answer it in Score on the web.")
}

/** What the person wrote and the chat doesn't show yet. */
@Composable
fun OnTheWay(letter: Letter, world: ChatWorld) {
    val inside = world.inside
    val isThere = inside.sent.values.any { it.key == letter.key }
    val now = inside.onItsWay?.takeIf { it.key == letter.key }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        Own {
            Text(textOf(letter.text, LONGEST_OWN), style = Type.body)
            val names = letter.files.joinToString(", ") { it.name }
            if (names.isNotEmpty() && names != letter.text) Quiet(names)
        }
        if (isThere) return@Column
        val refused = letter.refused
        val words = when {
            refused != null -> refused
            now != null && now.all > 0 && now.gone < now.all -> "Sending, ${now.gone * 100 / now.all} %"
            now != null -> "Sending…"
            letter.mayHaveArrived -> "Checking whether Score has it"
            inside.isBehind(letter) -> "Waits for the message before it"
            else -> "Sends when Score is reached"
        }
        Text(
            words, Modifier.padding(start = 56.dp, top = 6.dp, end = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = if (refused != null) colors.bad else colors.muted, style = Type.muted,
        )
        val canGoBack = now == null && (refused != null || !letter.mayHaveArrived)
        if (canGoBack || refused != null) FlowRow(Modifier.padding(start = 56.dp, top = 8.dp), Arrangement.spacedBy(10.dp), Arrangement.spacedBy(8.dp)) {
            Button("Take back", { world.presses.takeBack(letter) })
            if (refused != null) Button("Try again", { world.presses.sendAgain(letter) })
        }
    }
}

@Composable
private fun Own(content: @Composable ColumnScope.() -> Unit) = Box(Modifier.fillMaxWidth(), Alignment.CenterEnd) {
    Column(
        Modifier.padding(start = 56.dp).background(colors.violetGround, RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
        Arrangement.spacedBy(8.dp), content = content,
    )
}

/** Lower than a finger: Compose takes a press up to 48 dp around, and the words above and below stay close, as in the mock-up. */
private val LOW = 32.dp

/** All steps in one line; a press shows which tools they used. Their words stay in Score. */
@Composable
private fun Steps(messageId: String, steps: StepsPart) {
    var isOpen by rememberSaveable(messageId) { mutableStateOf(false) }
    val count = things(steps.count, "step", "steps")
    if (steps.names.isEmpty()) return Quiet(count)
    Column {
        Row(
            Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { isOpen = !isOpen }.heightIn(min = LOW).padding(end = 12.dp)
                .semantics { stateDescription = if (isOpen) "Open" else "Folded" },
            Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
        ) {
            SignIcon(if (isOpen) Sign.DOWN else Sign.RIGHT, null, 14.dp, colors.muted)
            Quiet(if (isOpen) "Hide the steps" else count)
        }
        if (isOpen) Column(Modifier.padding(start = 20.dp, bottom = 4.dp)) {
            for (name in steps.names) Text(lineOf(name, 120), color = colors.muted, style = Type.under.copy(fontFamily = FontFamily.Monospace))
        }
    }
}

/** Somebody writes or works, and the way to stop it. */
@Composable
fun Writing(words: String, onStop: () -> Unit) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
    Text(words, color = colors.muted, style = Type.muted)
    Row(
        Modifier.clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = onStop).heightIn(min = LOW).padding(horizontal = 12.dp),
        Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
    ) {
        SignIcon(Sign.STOP, null, 16.dp)
        Text("Stop", style = Type.muted.copy(fontWeight = Type.strong.fontWeight))
    }
}

@Composable
fun Quiet(words: String, modifier: Modifier = Modifier) = Text(words, modifier, color = colors.muted, style = Type.muted)
