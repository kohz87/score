package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Task
import app.score.companion.core.api.gaveOutWords
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.net.Told
import app.score.companion.core.task.COLUMNS
import app.score.companion.core.task.Filter
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.columnOf
import app.score.companion.core.task.filtered
import app.score.companion.core.task.words
import app.score.companion.model.Inside
import app.score.companion.model.sentenceOf
import java.time.LocalDateTime
import java.time.ZoneId

/** How the person looks at the board. It stays while they are on a page of it, in memory only. */
@Stable
class Board {
    var column by mutableStateOf("todo")
        private set
    val words = TextFieldState()
    var agentId by mutableStateOf<String?>(null)
    var isSearching by mutableStateOf(false)
        private set
    val list = LazyListState()
    val filter get() = Filter(agentId, words.text.toString())

    fun go(to: String) {
        column = to
        list.requestScrollToItem(0)
    }

    /** Closed it hides nothing any more. */
    fun search(isOn: Boolean) {
        isSearching = isOn
        if (isOn) return
        words.clearText()
        agentId = null
    }
}

/** The board, one column at a time. Only what is seen of it is drawn. */
@Composable
fun TasksPlace(inside: Inside, presses: Presses, now: LocalDateTime, nav: Nav, board: Board) = Box(Modifier.fillMaxSize()) {
    val filter = board.filter
    val shown = remember(inside.tasks, inside.agents, filter) { filtered(inside.tasks.orEmpty(), filter, inside.agents) }
    val column = remember(shown, board.column) { columnOf(shown, board.column) }
    // Score has some of them, and they stand here until the board was read again.
    val kept = (inside.made.values + inside.kept.filter { one -> inside.made.values.none { it.key == one.key } })
    val (asks, waits) = kept.partition { it.refused != null }
    Column(Modifier.fillMaxSize()) {
        TopBar("Tasks", inside.home?.waiting ?: 0, { nav.over(SheetKind.NEEDS) }) {
            SignButton(if (board.isSearching) Sign.CLOSE else Sign.SEARCH, if (board.isSearching) "Show all tasks" else "Find a task", { board.search(!board.isSearching) })
        }
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)), board.list,
            // The last card has to come out from under the button.
            PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 96.dp),
        ) {
            item("connection") { Column { ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) } } }
            items(asks, { "kept ${it.key}" }) { KeptCard(it, inside, presses, nav, now) }
            if (inside.tasks == null && kept.isEmpty()) return@LazyColumn
            if (board.isSearching) item("search") { Search(board, inside, nav) }
            item("columns") {
                val counts = remember(shown) { shown.groupingBy { it.column }.eachCount() }
                Segments(COLUMNS.map { (id, label) -> id to "$label ${(counts[id] ?: 0) + if (id == "todo") waits.size else 0}" }, board.column, board::go)
            }
            if (board.column == "todo") items(waits, { "kept ${it.key}" }) { KeptCard(it, inside, presses, nav, now) }
            items(column, { it.id }) { task -> TaskCard(task, inside.agents[task.agentId], now) { nav.task(task.id) } }
            if (column.isEmpty() && (waits.isEmpty() || board.column != "todo")) item("nothing") { Empty(if (filter.isOn) "Nothing here with these words or this agent." else "Nothing here.") }
        }
    }
    NewTaskButton(nav::write, Modifier.align(Alignment.BottomEnd))
}

/** `.fab`. With large letters the plus alone: the words would lie over those of a card. */
@Composable
private fun NewTaskButton(onClick: () -> Unit, modifier: Modifier) {
    val shape = RoundedCornerShape(18.dp)
    Row(
        modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)).padding(end = 18.dp, bottom = 18.dp).shadow(8.dp, shape).clip(shape)
            .background(colors.floating).clickable(role = Role.Button, onClick = onClick).heightIn(min = 56.dp).padding(horizontal = 20.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        val isLarge = LocalDensity.current.fontScale >= 1.3f
        SignIcon(Sign.PLUS, if (isLarge) "New task" else null, tint = Color.White)
        if (!isLarge) Text("New task", color = Color.White, style = Type.strong)
    }
}

@Composable
private fun Search(board: Board, inside: Inside, nav: Nav) = Column(Modifier.padding(bottom = 14.dp), Arrangement.spacedBy(8.dp)) {
    Field(board.words, "Find a task", Modifier.fillMaxWidth(), most = 1)
    val agent = inside.agents[board.agentId]
    Choice(if (agent == null) "Of all agents" else "Of ${nameOf(agent)}", agent != null, { nav.over(SheetKind.ONLY) }, agent?.let { { Face(it, 24.dp) } })
}

/** Whose tasks the board shows. */
@Composable
fun OnlySheet(inside: Inside, board: Board, onClose: () -> Unit) = Sheet("Whose tasks", onClose) {
    val counts = inside.tasks.orEmpty().groupingBy { it.agentId }.eachCount()
    val all = inside.agents.values.filter { it.id in counts }
    Card(padding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)) {
        PickRow("Of all agents", null, null, board.agentId == null, all.isEmpty()) { board.agentId = null; onClose() }
        all.forEachIndexed { n, agent ->
            PickRow(nameOf(agent), things(counts[agent.id] ?: 0, "task", "tasks"), agent, board.agentId == agent.id, n == all.lastIndex) { board.agentId = agent.id; onClose() }
        }
    }
}

/** `.sg`. As wide as the screen; what large letters leave no room for stands in a second line, so that no column is cut or hidden. */
@Composable
internal fun Segments(all: List<Pair<String, String>>, now: String, onPick: (String) -> Unit, isEven: Boolean = false) = FlowRow(
    Modifier.padding(bottom = 14.dp).fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(colors.raised).padding(4.dp).selectableGroup(),
    Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically,
) {
    for ((id, label) in all) {
        val isOn = id == now
        Box(
            (if (isEven && LocalDensity.current.fontScale < 1.3f) Modifier.weight(1f) else Modifier).clip(RoundedCornerShape(19.dp)).background(if (isOn) colors.card else Color.Transparent)
                .selectable(isOn, role = Role.Tab) { onPick(id) }.heightIn(min = 38.dp).padding(horizontal = 11.dp),
            Alignment.Center,
        ) {
            Text(label, color = if (isOn) colors.ink else colors.soft, maxLines = 1, softWrap = false,
                style = Type.under.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Normal))
        }
    }
}

@Composable
private fun TaskCard(task: Task, agent: Agent?, now: LocalDateTime, onClick: () -> Unit) = Card(Modifier.padding(bottom = 12.dp), onClick = onClick) {
    Text(lineOf(task.title), Modifier.padding(bottom = 4.dp), style = Type.card)
    val zone = ZoneId.systemDefault()
    val whenWords = if (task.column == "todo") task.start?.words(now, zone) else task.start?.lateWords(now, zone)
    if (whenWords != null) Quiet(whenWords)
    if (task.column == "todo") task.start?.heldUp()?.let { Text(it, color = colors.youInk, style = Type.muted) }
    // One that was missed says it with the time of this phone.
    val said = task.said?.takeIf { whenWords == null }?.let { textOf(it, 300) }
    if (!said.isNullOrEmpty()) Text(said, color = colors.soft, style = Type.muted, maxLines = 4, overflow = TextOverflow.Ellipsis)
    val gaveOut = gaveOutWords(task.gaveOut, now, zone)
    if (gaveOut != null) Quiet(gaveOut)
    Whose(agent) {
        // What it waits for stands above already.
        val note = task.note?.takeUnless { gaveOut != null || task.start != null && it.startsWith("Starts after") }?.let(::lineOf)
        if (task.resultNew) Chip("New", Tone.NEW)
        when (task.column) {
            "needs_you" -> Chip(note ?: "Needs you", Tone.YOU)
            "done" -> Chip(note ?: "Done", Tone.OK)
            else -> if (note != null) Chip(note)
        }
    }
}

/** Beside each other as in the mock-up; with large letters the chip has a line of its own. */
@Composable
private fun Whose(agent: Agent?, chips: @Composable () -> Unit) =
    FlowRow(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.SpaceBetween, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Row(Modifier.padding(end = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            if (agent != null) Face(agent, 24.dp)
            Text(
                agent?.let { lineOf(it.name, 60) } ?: "Nobody yet", color = colors.muted, style = Type.muted,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { chips() }
    }

/** One that this phone still keeps. What asks for a new yes stands over the columns, for nothing starts without it. */
@Composable
private fun KeptCard(task: NewTask, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) = Card(Modifier.padding(bottom = 12.dp), waits = task.refused != null) {
    val isThere = inside.made.values.any { it.key == task.key }
    val (refused, held) = task.refused to inside.keptHeld[task.key]
    Text(lineOf(task.title), Modifier.padding(bottom = 4.dp), style = Type.card)
    // "Now" over "it waited too long" would be odd.
    if (!task.isLate || task.begins.at != null || task.begins.after != null) Quiet(task.begins.words(now, ZoneId.systemDefault()) { id -> inside.tasks?.find { it.id == id }?.key ?: "another task" })
    val words = when {
        refused != null -> refused
        isThere -> "Score has it."
        held is Told.Refused || held == Told.NotUnderstood -> "${sentenceOf(held)} It is tried again by itself."
        task.mayHaveArrived -> "Checking whether Score has it"
        else -> "On this phone. Score gets it as soon as it is reached."
    }
    Text(words, Modifier.padding(top = 4.dp), color = if (refused != null) colors.ink else colors.muted, style = Type.muted)
    Whose(inside.agents[task.agentId]) { if (!isThere) Chip(if (refused != null) "Waits for you" else "Not sent yet", if (refused != null) Tone.YOU else Tone.PLAIN) }
    if (isThere || (refused == null && task.mayHaveArrived)) return@Card
    FlowRow(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
        if (task.isLate) Button(if (task.begins.after.isNullOrEmpty()) "Start now" else "Start after them", { presses.yes(task, null) }, look = ButtonLook.YOU)
        if (task.isLate) Button("Another time", { nav.over(SheetKind.WHEN, task.key) })
        if (refused != null && !task.isLate) Button("Try again", { presses.yes(task, null) }, look = ButtonLook.YOU)
        Button("Take back", { presses.takeBack(task); nav.write() })
    }
}
