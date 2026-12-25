package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Chat
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.Question
import app.score.companion.core.api.Task
import app.score.companion.core.api.UnknownWaiting
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.Inside

/** Chats, first form: which there are and how they stand. Opening one comes with part A2. */
@Composable
fun ChatsPlace(inside: Inside, presses: Presses, onBell: () -> Unit) {
    TopBar("Chats", inside.home?.waiting ?: 0, onBell)
    Body {
        ConnectionStrip(inside, presses)
        val chats = inside.chats?.filter { !it.archived } ?: return@Body
        val waiting = inside.waiting.filter { it.chatId != null }.associateBy { it.chatId }
        val (own, rooms) = chats.partition { it.kind == "agent" }
        // What needs the person stands at the top.
        val sorted = rooms.sortedByDescending { it.id in waiting }
        sorted.forEachIndexed { n, chat ->
            val first = inside.agents[chat.agentId ?: chat.members.firstOrNull()]
            ChatRow(chat, first, lineOf(chat.name), waiting[chat.id]?.let(::askWords) ?: workingWords(chat, inside.agents), chat.id in waiting, n == sorted.lastIndex)
        }
        if (own.isNotEmpty()) Section("Agents")
        own.forEachIndexed { n, chat ->
            val agent = inside.agents[chat.agentId]
            ChatRow(chat, agent, lineOf(agent?.name ?: chat.name), agent?.role?.let(::lineOf), chat.id in waiting, n == own.lastIndex)
        }
        if (chats.isEmpty()) Empty("No chats yet. Make an agent in Score, then its chat is here.")
    }
}

/** What the room asks, as the mock-up has it. The last words of the others aren't in the API's list of chats yet (part A2). */
private fun askWords(item: WaitingItem): String? = when (item) {
    is Approval -> "Asks: ${lineOf(item.title).replaceFirstChar(Char::lowercase)}"
    is Question -> "Asks: ${lineOf(item.question)}"
    is OtherWaiting -> lineOf(item.text)
    is UnknownWaiting -> null
}

private fun workingWords(chat: Chat, agents: Map<String, Agent>): String {
    val names = { ids: List<String> -> ids.mapNotNull { agents[it]?.name }.joinToString(", ") { lineOf(it, 40) } }
    return if (chat.working.isEmpty()) names(chat.members) else "${names(chat.working)} ${if (chat.working.size == 1) "is" else "are"} working…"
}

@Composable
private fun ChatRow(chat: Chat, face: Agent?, name: String, under: String?, needsYou: Boolean, isLast: Boolean) =
    ListRow(isLast, Modifier.semantics(mergeDescendants = true) { }) {
        Face(face, 42.dp)
        TwoLines(name, under?.ifEmpty { null }, oneLine = true)
        when {
            needsYou -> Chip("Needs you", Tone.YOU)
            chat.working.isNotEmpty() -> Chip("Working", Tone.OK)
            chat.unread > 0 -> Chip("${chat.unread} new")
        }
    }

private val COLUMNS = listOf("todo" to "To do", "doing" to "Doing", "needs_you" to "Needs you", "done" to "Done")

/** Tasks, first form: the board, one column at a time. Opening and making tasks comes with part A4. */
@Composable
fun TasksPlace(inside: Inside, presses: Presses, onBell: () -> Unit) {
    var column by rememberSaveable { mutableStateOf("todo") }
    TopBar("Tasks", inside.home?.waiting ?: 0, onBell)
    Body {
        ConnectionStrip(inside, presses)
        val tasks = inside.tasks ?: return@Body
        val counts = tasks.groupingBy { it.column }.eachCount()
        Segments(COLUMNS.map { (id, label) -> id to "$label ${counts[id] ?: 0}" }, column) { column = it }
        val shown = tasks.filter { it.column == column }
        for (task in shown) TaskCard(task, inside.agents[task.agentId])
        if (shown.isEmpty()) Empty("Nothing here.")
    }
}

/** `.sg`. As wide as the screen; with large letters it is wider and moves sideways. */
@Composable
private fun Segments(all: List<Pair<String, String>>, now: String, onPick: (String) -> Unit) = BoxWithConstraints(Modifier.padding(bottom = 14.dp)) {
    Row(
        Modifier.clip(RoundedCornerShape(22.dp)).background(colors.raised).horizontalScroll(rememberScrollState())
            .widthIn(min = maxWidth).padding(4.dp).selectableGroup(),
        Arrangement.SpaceBetween, Alignment.CenterVertically,
    ) {
        for ((id, label) in all) {
            val isOn = id == now
            Box(
                Modifier.clip(RoundedCornerShape(19.dp)).background(if (isOn) colors.card else Color.Transparent)
                    .selectable(isOn, role = Role.Tab) { onPick(id) }.heightIn(min = 38.dp).padding(horizontal = 11.dp),
                Alignment.Center,
            ) {
                Text(label, color = if (isOn) colors.ink else colors.soft, maxLines = 1, softWrap = false,
                    style = Type.under.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Normal))
            }
        }
    }
}

@Composable
private fun TaskCard(task: Task, agent: Agent?) = Card(Modifier.padding(bottom = 12.dp).semantics(mergeDescendants = true) { }) {
    Text(lineOf(task.title), Modifier.padding(bottom = 4.dp), style = Type.card)
    // Beside each other as in the mock-up; with large letters the chip has a line of its own.
    FlowRow(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.SpaceBetween, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Row(Modifier.padding(end = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            if (agent != null) Face(agent, 24.dp)
            Text(
                agent?.let { lineOf(it.name, 60) } ?: "Nobody yet", color = colors.muted, style = Type.muted,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        val note = task.note?.let(::lineOf)
        when (task.column) {
            "needs_you" -> Chip(note ?: "Needs you", Tone.YOU)
            "done" -> Chip(note ?: "Done", Tone.OK)
            else -> if (note != null) Chip(note)
        }
    }
}

/** What waits, to read. Answering comes with part A3, so each card says where to answer until then. */
@Composable
fun NeedsSheet(inside: Inside, onClose: () -> Unit) = Sheet(if (inside.waiting.isEmpty()) "Nothing needs you" else "Needs you", onClose) {
    for (item in inside.waiting) Card(Modifier.padding(bottom = 12.dp).semantics(mergeDescendants = true) { }, waits = true) {
        val (agentId, title, under) = when (item) {
            is Approval -> Triple(item.agentId, lineOf(item.title), textOf((listOf(item.command) + item.lines).filter(String::isNotBlank).joinToString("\n"), 600))
            is Question -> Triple(item.agentId, textOf(item.question, 600), null)
            is OtherWaiting -> Triple(null, lineOf(item.text), null)
            is UnknownWaiting -> Triple(null, "Something new waits", null)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            val agent = inside.agents[agentId]
            if (agent != null) Face(agent, 30.dp)
            Text(title, Modifier.weight(1f), style = Type.card)
        }
        if (!under.isNullOrEmpty()) Text(under, Modifier.padding(top = 6.dp), color = colors.soft, style = Type.muted)
        Text("Answer it in Score on the web.", Modifier.padding(top = 10.dp), color = colors.muted, style = Type.muted)
    }
}
