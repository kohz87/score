package app.score.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Chat
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.Question
import app.score.companion.core.api.UnknownWaiting
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.api.lineOf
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
