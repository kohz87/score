package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Which chats there are, how they stand and what was said last. */
@Composable
fun ChatsPlace(inside: Inside, presses: Presses, now: LocalDateTime, onSheet: (SheetKind) -> Unit, onChat: (ChatKey) -> Unit) {
    TopBar("Chats", inside.home?.waiting ?: 0, { onSheet(SheetKind.NEEDS) })
    Body {
        ConnectionStrip(inside, presses) { onSheet(SheetKind.AGAIN) }
        val chats = inside.chats?.filter { !it.archived } ?: return@Body
        val waiting = inside.waiting.filter { it.chatId != null }.associateBy { it.chatId }
        val (own, rooms) = chats.partition { it.kind == "agent" }
        // What needs the person stands at the top, then the newest words.
        val sorted = rooms.sortedWith(compareByDescending<Chat> { it.id in waiting }.thenByDescending { it.last?.said ?: Instant.EPOCH })
        sorted.forEachIndexed { n, chat ->
            val first = inside.agents[chat.agentId ?: chat.members.firstOrNull()]
            ChatRow(chat, first, lineOf(chat.name), waiting[chat.id]?.let(::askWords) ?: roomWords(chat, inside.agents), chat.id in waiting, n == sorted.lastIndex, now, onChat)
        }
        if (own.isNotEmpty()) Section("Agents")
        own.forEachIndexed { n, chat ->
            val agent = inside.agents[chat.agentId]
            ChatRow(chat, agent, lineOf(agent?.name ?: chat.name), agent?.role?.let(::lineOf), chat.id in waiting, n == own.lastIndex, now, onChat)
        }
        if (chats.isEmpty()) Empty("No chats yet. Make an agent in Score, then its chat is here.")
    }
}

/** What the room asks, as the mock-up has it. */
private fun askWords(item: WaitingItem): String? = when (item) {
    is Approval -> "Asks: ${lineOf(item.title).replaceFirstChar(Char::lowercase)}"
    is Question -> "Asks: ${lineOf(item.question)}"
    is OtherWaiting -> lineOf(item.text)
    is UnknownWaiting -> null
}

/** Who works there, or the last words, or who is in it. */
private fun roomWords(chat: Chat, agents: Map<String, Agent>): String {
    val names = { ids: List<String> -> ids.mapNotNull { agents[it] }.joinToString(", ") { lineOf(it.name, 40) } }
    val last = chat.last
    return when {
        chat.working.isNotEmpty() -> "${names(chat.working)} ${if (chat.working.size == 1) "is" else "are"} working…"
        // Words of somebody outside must never look like those of who passed them on.
        last != null -> "${if (last.agentId == null) "You" else nameOf(agents[last.agentId])}${if (last.fromOthers) ", written by somebody else" else ""}: ${lineOf(last.text)}"
        else -> names(chat.members)
    }
}

/** Today the time, before that the day. */
fun whenSaid(at: Instant, now: LocalDateTime): String {
    val then = at.atZone(ZoneId.systemDefault()).toLocalDateTime()
    val pattern = when {
        then.toLocalDate() == now.toLocalDate() -> "HH:mm"
        then.year == now.year -> "d MMM"
        else -> "d MMM yyyy"
    }
    return DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(then)
}

@Composable
private fun ChatRow(chat: Chat, face: Agent?, name: String, under: String?, needsYou: Boolean, isLast: Boolean, now: LocalDateTime, onChat: (ChatKey) -> Unit) =
    ListRow(isLast, Modifier.clickable(role = Role.Button) { onChat(ChatKey(chat.id)) }) {
        Face(face, 42.dp)
        TwoLines(name, under?.ifEmpty { null }, oneLine = true)
        when {
            needsYou -> Chip("Needs you", Tone.YOU)
            chat.working.isNotEmpty() -> Chip("Working", Tone.OK)
            chat.unread > 0 -> Chip("${chat.unread} new")
            else -> chat.last?.let { Quiet(whenSaid(it.said, now)) }
        }
    }

private val COLUMNS = listOf("todo" to "To do", "doing" to "Doing", "needs_you" to "Needs you", "done" to "Done")

/** Tasks, first form: the board, one column at a time. Opening and making tasks comes with part A4. */
@Composable
fun TasksPlace(inside: Inside, presses: Presses, onSheet: (SheetKind) -> Unit) {
    var column by rememberSaveable { mutableStateOf("todo") }
    TopBar("Tasks", inside.home?.waiting ?: 0, { onSheet(SheetKind.NEEDS) })
    Body {
        ConnectionStrip(inside, presses) { onSheet(SheetKind.AGAIN) }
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

/** What waits. A question is answered here; approvals come with part A3, so their cards say where to answer until then. */
@Composable
fun NeedsSheet(inside: Inside, presses: Presses, onChat: (ChatKey) -> Unit, onClose: () -> Unit) = Sheet(if (inside.waiting.isEmpty()) "Nothing needs you" else "Needs you", onClose) {
    for (item in inside.waiting) {
        if (item is Question) {
            QuestionCard(item, inside, presses)
            continue
        }
        Card(Modifier.padding(bottom = 12.dp).semantics(mergeDescendants = true) { }, waits = true) {
            val (agentId, title, under) = when (item) {
                is Approval -> Triple(item.agentId, lineOf(item.title), textOf((listOf(item.command) + item.lines).filter(String::isNotBlank).joinToString("\n"), 600))
                is OtherWaiting -> Triple(null, lineOf(item.text), null)
                else -> Triple(null, "Something new waits", null)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                val agent = inside.agents[agentId]
                if (agent != null) Face(agent, 30.dp)
                Text(title, Modifier.weight(1f), style = Type.card)
            }
            if (!under.isNullOrEmpty()) Text(under, Modifier.padding(top = 6.dp), color = colors.soft, style = Type.muted)
            Quiet("Answer it in Score on the web.", Modifier.padding(top = 10.dp))
            val chatId = item.chatId
            if (chatId != null) Button("Open the chat", { onChat(ChatKey(chatId)) }, Modifier.padding(top = 12.dp))
        }
    }
}
