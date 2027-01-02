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
import app.score.companion.core.api.Agent
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.Message
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Letter
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.sentenceOf
import app.score.companion.ui.screen.WatchLine

/** What the messages of one chat need besides themselves. */
/** `taskId`: they are the result of this task, and its files are asked for by it. */
class ChatWorld(val chatId: String, val inside: Inside, val presses: ChatPresses, val nav: Nav, val taskId: String? = null) {
    val link: (String) -> Unit = { nav.over(SheetKind.LINK, it) }
}

fun nameOf(agent: Agent?): String = lineOf(agent?.name ?: "An agent", 60)

/** Where a message begins in a list, and where it goes on. */
private val BETWEEN = 18.dp
private val WITHIN = 8.dp

/** `.u` for the person's own words, `.a` for an agent's: a line of the list, with the room above it. */
@Composable
fun Said(row: PieceRow, world: ChatWorld, modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().padding(top = if (row.isFirst) BETWEEN else WITHIN)) {
    when {
        row.piece is Piece.Own -> Shown(row.piece, row.message, world)
        row.isFirst -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val agent = world.inside.agents[row.message.agentId]
            Face(agent, 30.dp)
            Column(Modifier.weight(1f)) {
                Text(nameOf(agent), style = Type.writer)
                Shown(row.piece, row.message, world)
            }
        }
        else -> Box(Modifier.padding(start = 40.dp)) { Shown(row.piece, row.message, world) }
    }
}

@Composable
fun Shown(piece: Piece, message: Message, world: ChatWorld) {
    fun at(file: FilePart) = FileAt(world.chatId, message.id, file, world.taskId)
    when (piece) {
        is Piece.Words -> ByOthers(piece.fromOthers) { Words(piece.blocks, world.link) }
        is Piece.Plain -> ByOthers(piece.fromOthers) { SelectionContainer { Text(piece.text, style = Type.body) } }
        is Piece.Drawing -> DrawnCard(piece.drawn, piece.isReady, message, world)
        is Piece.Picture -> NamedShown(piece.named, message, world)
        is Piece.Steps -> Steps(message.id, piece.part)
        is Piece.Pictures -> Pictures(piece.files.map(::at), piece.isAlone, world)
        is Piece.Document -> FileRow(at(piece.file), piece.file.size, world)
        is Piece.Approval -> if (world.inside.waiting.any { it.id == piece.id }) Asked(world) else Quiet("Asked for your yes. It was answered.")
        is Piece.Note -> Quiet(piece.words)
        is Piece.Outside -> Outside(piece, message, world)
        is Piece.Own -> Own { for (one in piece.pieces) Shown(one, message, world) }
        Piece.Writing -> Column {
            message.screen?.let { WatchLine(it, world.inside, world.nav) }
            Writing("is writing…") { world.presses.stop(world.chatId, message.id) }
        }
    }
}

/** Words of somebody outside must never look like those of who passed them on. */
@Composable
private fun ByOthers(isSo: Boolean, words: @Composable () -> Unit) = if (!isSo) words() else Column(verticalArrangement = Arrangement.spacedBy(WITHIN)) {
    Quiet("Written by somebody else:")
    words()
}

/** Nobody outside a room gets its messages, until the person says so here. */
@Composable
private fun Outside(piece: Piece.Outside, message: Message, world: ChatWorld) = Column(verticalArrangement = Arrangement.spacedBy(WITHIN)) {
    Quiet(piece.words)
    if (message.id to piece.agentId in world.inside.adding) Quiet("Adding…")
    else Button("Add ${nameOf(world.inside.agents[piece.agentId])}", { world.presses.add(world.chatId, message.id, piece.agentId) })
}

private const val LONGEST_OWN = 20_000

/** An approval in the chat: what it is about, and its answers, stand behind the bell. */
@Composable
private fun Asked(world: ChatWorld) = Card(waits = true, onClick = { world.nav.over(SheetKind.NEEDS) }) {
    Text("This needs your yes", style = Type.card)
    Quiet("Press to read and answer it.")
}

/** What the person wrote and the chat doesn't show yet. */
@Composable
fun OnTheWay(letter: Letter, world: ChatWorld, modifier: Modifier = Modifier) {
    val inside = world.inside
    val isThere = inside.sent.values.any { it.key == letter.key }
    val now = inside.onItsWay[letter.key]
    Column(modifier.fillMaxWidth().padding(top = BETWEEN), horizontalAlignment = Alignment.End) {
        Own {
            Text(textOf(letter.text, LONGEST_OWN), style = Type.body)
            val names = letter.files.joinToString(", ") { it.name }
            if (names.isNotEmpty() && names != letter.text) Quiet(names)
            // As the chat shows it once it is there: never as the person's own words.
            letter.shared?.takeIf(String::isNotEmpty)?.let { ByOthers(true) { Text(textOf(it, LONGEST_OWN), style = Type.body) } }
        }
        if (isThere) return@Column
        val refused = letter.refused
        val held = inside.held[letter.key]
        val words = when {
            refused != null -> refused
            now != null && now.all > 0 && now.gone < now.all -> "Sending, ${now.gone * 100 / now.all} %"
            now != null -> "Sending…"
            held is Told.Refused || held == Told.NotUnderstood -> "${sentenceOf(held)} It is tried again by itself."
            letter.mayHaveArrived -> "Checking whether Score has it"
            inside.isBehind(letter) -> "Waits for the message before it"
            else -> "Sends when Score is reached"
        }
        Text(
            words, Modifier.padding(start = 56.dp, top = 6.dp, end = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = if (refused != null || held is Told.Refused) colors.bad else colors.muted, style = Type.muted,
        )
        // One that Score answered with an error: Score is asked first whether it is there all the same.
        val canGoBack = now == null && (refused != null || held is Told.Refused || !letter.mayHaveArrived)
        val canTry = refused != null || (held != null && now == null)
        if (canGoBack || canTry) FlowRow(Modifier.padding(start = 56.dp, top = 8.dp), Arrangement.spacedBy(10.dp), Arrangement.spacedBy(8.dp)) {
            if (canGoBack) Button("Take back", { world.presses.takeBack(letter) })
            if (canTry) Button("Try again", { world.presses.sendAgain(letter) })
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
