package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Chat
import app.score.companion.core.api.Question
import app.score.companion.core.api.lineOf
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import kotlinx.coroutines.launch

fun membersOf(chat: Chat?, inside: Inside): List<Agent> = chat?.members.orEmpty().mapNotNull { inside.agents[it] }

/** One chat or room: the newest at the bottom, what is older comes by itself on the way up. */
@Composable
fun ChatScreen(key: ChatKey, inside: Inside, presses: Presses, nav: Nav) = Column(Modifier.fillMaxSize()) {
    val chat = inside.chats?.find { it.id == key.chatId }
    val agent = chat?.agentId?.let { inside.agents[it] }
    val isRoom = chat != null && chat.kind != "agent"
    val members = if (isRoom) membersOf(chat, inside) else emptyList()
    val title = if (isRoom) lineOf(chat.name) else agent?.let(::nameOf) ?: chat?.name?.let(::lineOf) ?: "Chat"
    val under = if (isRoom) members.joinToString(", ", transform = ::nameOf).ifEmpty { null } else agent?.let { "${lineOf(it.role)} · ${stateOf(it)}" }
    TopBar(title, inside.home?.waiting ?: 0, { nav.over(SheetKind.NEEDS) }, under = under, onBack = nav::back, onTitle = if (isRoom) ({ nav.over(SheetKind.MEMBERS) }) else null)

    val world = ChatWorld(key.chatId, inside, presses, nav)
    val talk = inside.talks[key]
    val waiting = inside.waitingIn(key)
    val messages = talk?.items.orEmpty().filter { it.parts.isNotEmpty() || it.writing }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val cache = remember { PieceRows() }
    val rows = remember(messages) { cache.of(messages) }
    val questions = inside.waiting.filterIsInstance<Question>().filter { it.chatId == key.chatId }
    val working = chat?.working.orEmpty().filter { id -> messages.none { it.writing && it.agentId == id } }
    val isAtEnd by remember { derivedStateOf { list.isAtEnd } }
    val newest = questions.lastOrNull()?.id ?: working.ifEmpty { null }?.let { "working" } ?: waiting.lastOrNull()?.key ?: rows.lastOrNull()?.key
    list.Follow(newest)
    LaunchedEffect(isAtEnd, messages.lastOrNull()?.id, chat?.unread) { if (isAtEnd) messages.lastOrNull()?.let { presses.seen(key.chatId, it.id) } }

    Box(Modifier.weight(1f).fillMaxWidth()) {
        LazyColumn(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)), list,
            PaddingValues(start = 16.dp, top = 8.dp, end = 16.dp, bottom = 18.dp), reverseLayout = true,
        ) {
            items(questions.asReversed(), { "question ${it.id}" }) { QuestionCard(it, inside, presses, Modifier.padding(top = 18.dp)) }
            if (working.isNotEmpty()) item("working") {
                val says = "${working.joinToString(", ") { nameOf(inside.agents[it]) }} ${if (working.size == 1) "is" else "are"} working…"
                val own = messages.lastOrNull { it.agentId == null }
                Box(Modifier.padding(top = 18.dp)) { if (own == null) Quiet(says) else Writing(says) { presses.stop(key.chatId, own.id) } }
            }
            items(waiting.asReversed(), { "letter ${it.key}" }) { OnTheWay(it, world) }
            items(rows.asReversed(), { it.key }) { Said(it, world, Modifier.keepingPlace(list, it.key)) }
            if (talk?.before != null) item("older") {
                if (key in inside.olderFailed) Button("Load older messages", { presses.older(key) })
                else {
                    // Asked for when it comes near the screen, and again when there is still more.
                    LaunchedEffect(talk.before) { presses.older(key) }
                    Quiet("Loading older messages…", Modifier.padding(vertical = 8.dp))
                }
            }
            item("connection") { Column { ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) } } }
        }
        if (!isAtEnd) SignButton(
            Sign.DOWN, "To the newest message", { scope.launch { list.animateScrollToItem(0) } },
            Modifier.align(Alignment.BottomEnd).padding(16.dp).border(1.dp, colors.line, CircleShape), ground = colors.card,
        )
        if (talk != null && messages.isEmpty() && waiting.isEmpty()) Box(Modifier.padding(horizontal = 16.dp)) { Empty(if (isRoom) "Nothing was said here yet. Name an agent with @ to ask it." else "Nothing was said here yet.") }
    }
    Column(Modifier.background(colors.ground).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)).padding(top = 6.dp, bottom = 6.dp)) {
        Composer(key, if (isRoom) "Write to the room" else "Write to $title", presses, nav, isHome = false, members) { scope.launch { list.scrollToItem(0) } }
    }
}
