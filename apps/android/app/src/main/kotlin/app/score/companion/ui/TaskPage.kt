package app.score.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Happened
import app.score.companion.core.api.Message
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.gaveOutWords
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.task.COLUMNS
import app.score.companion.core.task.TaskChange
import app.score.companion.core.task.costWords
import app.score.companion.core.task.tookWords
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.ui.screen.WatchLine
import java.time.LocalDateTime
import java.time.ZoneId

/** An older Score knows its files only by the chat. */
internal fun TaskDetail.asksFilesByTask(): String? = id.takeIf { key.isNotEmpty() }

/** What its agent wrote about the work stands first; its last message has the rest, unless it says the same. */
private fun resultOf(task: TaskDetail): Message? {
    val (said, message) = task.said?.trim().orEmpty() to task.result
    if (said.isEmpty() || message?.parts.orEmpty().any { it is TextPart && said in it.text }) return message
    val first = listOf(TextPart(said))
    return message?.run { Message(id, agentId, at, writing, first + parts, chatId) } ?: Message("said", task.agentId ?: "score", task.doneAt ?: return null, false, first)
}

private fun under(task: TaskDetail, now: LocalDateTime): String {
    val column = task.done?.let { "Done ${whenSaid(it, now)}" } ?: COLUMNS.toMap()[task.column].orEmpty()
    return listOf(lineOf(task.key, 20), column).filter(String::isNotEmpty).joinToString(" · ")
}

/** One task: what it needs, what came of it, what can be done, and what happened. Of a finished one the result stands first. */
@Composable
fun TaskPage(id: String, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) = Column(Modifier.fillMaxSize()) {
    val outcome = inside.outcome?.takeIf { it.taskId == id }
    val task = (outcome as? Outcome.There)?.task
    PageBar(task?.let { lineOf(it.title) } ?: "Task", nav::back, under = task?.let { under(it, now) }) { Bell(inside.home?.waiting ?: 0) { nav.over(SheetKind.NEEDS) } }
    var isWhole by remember(id) { mutableStateOf(false) }
    val result = remember(task) { task?.let(::resultOf) }
    // Where an older Score doesn't say the chat, its files can't be asked for.
    val world = ChatWorld(result?.chatId ?: task?.chatId.orEmpty(), inside, presses, nav, task?.asksFilesByTask())
    val pieces = remember(result) { result?.let(::piecesOf).orEmpty().flatMap { if (it is Piece.Own) it.pieces else listOf(it) } }
        .filter { it !is Piece.Document && it !is Piece.Pictures && it !is Piece.Picture || world.taskId != null || world.chatId.isNotEmpty() }
    val bottom = WindowInsets.safeDrawing.asPaddingValues().calculateBottomPadding()
    LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 24.dp + bottom)) {
        item("connection") { Column { ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) } } }
        if (task == null) return@LazyColumn item("not") { Empty((outcome as? Outcome.Not)?.sentence ?: "Reading it from Score…") }
        val isBusy = id in inside.answering
        // A start card says itself what it is about.
        if (task.need != null && task.starting == null) item("need") { NeedCard(task, presses, isBusy) }
        task.starting?.let { startCard(it, inside, presses, isBusy, nav.sheet != null || inside.arrived.isNotEmpty(), now) }
        if (task.isStartUnread) item("unread") { Quiet("This phone can’t show what its agent would get. Read it and start it in Score on the web.", Modifier.padding(bottom = 12.dp)) }
        if (pieces.isNotEmpty() || task.done != null) result(task, result, pieces, world)
        task.screen?.let { item("screen") { WatchLine(it, inside, nav) } }
        item("moves") { Moves(task, presses, nav, isBusy) }
        item("facts") { Facts(task, inside, presses, nav, now, isBusy) }
        if (task.text.isNotBlank()) item("text") {
            Section("What needs doing")
            Card { SelectionContainer { Text(textOf(task.text, LONGEST), style = Type.body) } }
        }
        if (task.history.isNotEmpty()) history(task.history, isWhole, inside, now) { isWhole = true }
        val chatId = task.chatId
        if (chatId != null && inside.chats.orEmpty().any { it.id == chatId }) item("chat") {
            Button("Open its chat", { nav.chat(ChatKey(chatId)) }, Modifier.fillMaxWidth().padding(top = 20.dp))
        }
    }
    if (task?.done != null && task.resultNew) LaunchedEffect(task.id, task.changedAt) { presses.opened(task) }
}

private const val LONGEST = 20_000
/** Of what happened the last ones stand here; the rest is a press away. */
private const val LATELY = 5

private fun LazyListScope.result(task: TaskDetail, result: Message?, pieces: List<Piece>, world: ChatWorld) {
    item("who") {
        Row(Modifier.partOfCard(isFirst = true, isLast = false).padding(start = 16.dp, top = 16.dp, end = 16.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            val agent = world.inside.agents[task.agentId]
            if (agent != null) Face(agent, 24.dp)
            Quiet(agent?.let(::nameOf).orEmpty(), Modifier.weight(1f))
            if (task.resultNew) Chip("New", Tone.NEW)
            if (task.done != null) Chip("Done", Tone.OK)
        }
    }
    itemsIndexed(pieces, { n, _ -> "piece $n" }) { n, piece ->
        Box(Modifier.partOfCard(false, n == pieces.lastIndex).padding(start = 16.dp, top = if (n == 0) 12.dp else 8.dp, end = 16.dp, bottom = if (n == pieces.lastIndex) 16.dp else 0.dp)) {
            Shown(piece, checkNotNull(result), world)
        }
    }
    if (pieces.isEmpty()) item("nothing") {
        Quiet("It has no words of its own. The chat of the task may say more.", Modifier.partOfCard(false, isLast = true).padding(start = 16.dp, top = 12.dp, end = 16.dp, bottom = 16.dp))
    }
}

/** Why it waits for the person, in the words of the web, and the answers its agent offers. */
@Composable
private fun NeedCard(task: TaskDetail, presses: Presses, isBusy: Boolean) = Card(Modifier.padding(bottom = 12.dp), waits = true) {
    val need = task.need ?: return@Card
    Text(lineOf(need.words), style = Type.card)
    val why = textOf(need.why, 1_200)
    if (why.isNotEmpty()) Text(why, Modifier.padding(top = 4.dp), color = colors.soft, style = Type.body)
    if (task.move("answer") == null || need.choices.isEmpty()) return@Card
    Column(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
        for (choice in need.choices) Button(textOf(choice, 300), { presses.act(task, "answer", choice) }, Modifier.fillMaxWidth(), isOn = !isBusy)
    }
}

/** What is possible now, the first of it as large as the screen. Score decides which these are, and looks again when one is pressed. */
@Composable
private fun Moves(task: TaskDetail, presses: Presses, nav: Nav, isBusy: Boolean) = Column(Modifier.padding(top = 12.dp), Arrangement.spacedBy(10.dp)) {
    val go = { action: String, asks: String? ->
        when (asks) {
            null -> presses.act(task, action)
            "words" -> nav.over(SheetKind.WORDS, action)
            "agent" -> nav.over(SheetKind.GIVE)
            else -> nav.over(SheetKind.SURE, action)
        }
    }
    // What is signed has its own buttons, under all that is read first.
    val all = task.moves.filter { it.asks in KNOWN }
    // Beside a Start nothing else is as large as it.
    val first = all.firstOrNull()?.takeIf { it.action != "archive" && task.starting == null }
    if (first != null) {
        Button(lineOf(first.label, 60), { go(first.action, first.asks) }, Modifier.fillMaxWidth(), if (task.need != null) ButtonLook.YOU else ButtonLook.INK, isOn = !isBusy)
    }
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
        for (move in all - listOfNotNull(first).toSet()) Button(lineOf(move.label, 60), { go(move.action, move.asks) }, isOn = !isBusy)
        if (task.key.isNotEmpty() && task.onlyInScore == null) Button("Comment", { nav.over(SheetKind.WORDS, "comment") }, isOn = !isBusy)
    }
    if (isBusy) Quiet("Telling Score…")
    task.onlyInScore?.let { Quiet(textOf(it, 400)) }
}

/** What a move may ask before; one that asks something this app doesn't know is for the web. */
private val KNOWN = listOf(null, "words", "agent", "sure")

@Composable
private fun Facts(task: TaskDetail, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime, isBusy: Boolean) = Card(Modifier.padding(top = 16.dp), padding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)) {
    val zone = ZoneId.systemDefault()
    val agent = inside.agents[task.agentId]
    val start = task.start?.takeIf { task.column == "todo" || task.canChange("when") }
    val cost = costWords(task.cost)
    val rows = buildList<@Composable (Boolean) -> Unit> {
        add { isLast ->
            Fact("Who does it", agent?.let(::nameOf) ?: "Nobody yet", isLast, { nav.over(SheetKind.WHO) }.takeIf { task.canChange("who") && !isBusy }) { if (agent != null) Face(agent, 24.dp) }
        }
        if (start != null) add { isLast ->
            val words = listOfNotNull(start.words(now, zone) ?: "As soon as its agent is free", start.heldUp()).joinToString("\n")
            Fact("When does it start?", words, isLast, { nav.over(SheetKind.WHEN) }.takeIf { task.canChange("when") && !isBusy })
        }
        gaveOutWords(task.gaveOut, now, zone)?.let { add { isLast -> Fact("What it waits for", it, isLast) } }
        if (task.canChange("check")) add { isLast ->
            SwitchRow("I want to check the result", "It counts as done when you say so", task.check, isLast) { if (!isBusy) presses.edit(task, TaskChange(check = it)) }
        }
        task.tookSec?.let { add { isLast -> Fact("How long it took", tookWords(it), isLast) } }
        if (cost != null) add { isLast -> Fact("What it cost", cost, isLast) }
    }
    rows.forEachIndexed { n, row -> row(n == rows.lastIndex) }
}

@Composable
private fun Fact(title: String, words: String, isLast: Boolean, onChange: (() -> Unit)? = null, before: @Composable () -> Unit = { }) = ListRow(
    isLast, if (onChange == null) Modifier.semantics(mergeDescendants = true) { } else Modifier.clickable(onClickLabel = "Change it", role = Role.Button, onClick = onChange),
) {
    before()
    Column(Modifier.weight(1f)) {
        Quiet(title)
        Text(words, style = Type.body)
    }
    if (onChange != null) SignIcon(Sign.RIGHT, null, 18.dp, colors.muted)
}

/** The newest first. */
private fun LazyListScope.history(all: List<Happened>, isWhole: Boolean, inside: Inside, now: LocalDateTime, onWhole: () -> Unit) {
    item("history") { Section("What happened") }
    val shown = all.sortedByDescending { it.then }.let { if (isWhole) it else it.take(LATELY) }
    items(shown) { one ->
        Column(Modifier.fillMaxWidth().padding(start = 4.dp, bottom = 14.dp).semantics(mergeDescendants = true) { }) {
            Quiet("${inside.agents[one.agentId]?.let(::nameOf) ?: if (one.agentId == null) "You or Score" else "An agent"} · ${whenSaid(one.then, now)}")
            Text(textOf(one.text, 2_000), color = colors.soft, style = Type.body)
        }
    }
    if (shown.size < all.size) item("whole") { Small("Show all ${all.size}", onWhole) }
}
