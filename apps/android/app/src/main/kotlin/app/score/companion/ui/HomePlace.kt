package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.Question
import app.score.companion.core.api.lineOf
import app.score.companion.model.Inside
import app.score.companion.ui.screen.ScreenOnHome
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId

fun greeting(hour: Int): String = when (hour) {
    in 5..11 -> "Good morning"
    in 12..17 -> "Good afternoon"
    else -> "Good evening"
}

fun things(n: Int, one: String, many: String): String = if (n == 1) "1 $one" else "$n $many"

/** So many messages stand on Home; the rest of the conversation is a press away. */
private const val LAST_WORDS = 6

/** What stands under the day's card, in the order it happened. */
sealed interface OnHome {
    val at: Instant

    class Words(val message: Message) : OnHome { override val at: Instant = message.written }
    class Result(val result: Home.Result) : OnHome { override val at: Instant = result.done }
}

/** A result stands where it was finished; one older than all the words that are shown stands first. */
fun onHome(messages: List<Message>, results: List<Home.Result>): List<OnHome> =
    (messages.filter { it.parts.isNotEmpty() || it.writing }.takeLast(LAST_WORDS).map(OnHome::Words) + results.map(OnHome::Result)).sortedBy { it.at }

/** Home: how it stands, the last words with the main agent, what was finished, and the box to ask it anything. */
@Composable
fun HomePlace(inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) = Column(Modifier.fillMaxSize()) {
    val home = inside.home
    val agent = home?.main?.let { inside.agents[it.agentId] }
    val name = agent?.let(::nameOf) ?: "Home"
    val key = inside.mainChat
    val talk = key?.let { inside.talks[it] }
    val waiting = key?.let(inside::waitingIn).orEmpty()
    val list = rememberLazyListState()
    // What was just written, and what is answered to it, is looked at; what was there before isn't jumped to, and a finger ends it.
    var follows by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(list) { list.interactionSource.interactions.collect { if (it is DragInteraction.Start) follows = false } }
    LaunchedEffect(follows) { if (follows) snapshotFlow { list.canScrollForward }.collect { if (it) list.animateScrollToItem(list.layoutInfo.totalItemsCount - 1) } }
    val cache = remember { PieceRows() }
    TopBar(name, home?.waiting ?: 0, { nav.over(SheetKind.NEEDS) }, agent, agent?.let { "Your main agent · ${stateOf(it)}" })
    LazyColumn(
        Modifier.weight(1f).fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)), list,
        PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 18.dp),
    ) {
        item("connection") { Column { ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) } } }
        if (home != null && inside.way == null) item("tell") { TellCard(presses) { nav.over(SheetKind.TELL) } }
        if (home == null) return@LazyColumn
        item("day") { Day(inside, home, nav, now) }
        if (home.screen != null) item("screen") { ScreenOnHome(inside, presses, nav) }
        if (key == null) return@LazyColumn item("none") { Empty("Score has no main agent yet. Choose one there, on Home.") }
        val world = ChatWorld(key.chatId, inside, presses, nav)
        if (talk != null && (talk.before != null || talk.items.size > LAST_WORDS)) item("earlier") { Box(Modifier.padding(top = 18.dp)) { Earlier { nav.chat(key) } } }
        val all = onHome(talk?.items.orEmpty(), home.results)
        val rows = cache.of(all.mapNotNull { (it as? OnHome.Words)?.message }).groupBy { it.message.id }
        for (one in all) when (one) {
            is OnHome.Words -> items(rows[one.message.id].orEmpty(), { it.key }) { Said(it, world) }
            is OnHome.Result -> item("result ${one.result.taskId}") {
                Finished(one.result) { nav.task(one.result.taskId) }
            }
        }
        items(waiting, { "letter ${it.key}" }) { OnTheWay(it, world) }
        items(inside.waiting.filterIsInstance<Question>().filter { it.chatId == key.chatId }, { "question ${it.id}" }) { QuestionCard(it, inside, presses, Modifier.padding(top = 18.dp)) }
        // The end itself, to scroll to: the last line may be longer than the screen.
        item("end") { Spacer(Modifier.height(1.dp)) }
    }
    if (key != null) talk?.items?.lastOrNull()?.let { last -> LaunchedEffect(last.id, inside.chats) { presses.seen(key.chatId, last.id) } }
    if (key != null) Box(Modifier.background(colors.ground).padding(top = 6.dp, bottom = 4.dp)) {
        Composer(key, "Ask $name anything", presses, nav, isHome = true) { follows = true }
    }
}

@Composable
private fun Day(inside: Inside, home: Home, nav: Nav, now: LocalDateTime) {
    val today = inside.tasks.orEmpty().count { it.column == "done" && it.changed.atZone(ZoneId.systemDefault()).toLocalDate() == now.toLocalDate() }
    var isOpen by rememberSaveable { mutableStateOf(true) }
    Card {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = if (isOpen) "Fold" else "Open", role = Role.Button) { isOpen = !isOpen }.heightIn(min = 32.dp)
                .semantics { stateDescription = if (isOpen) "Open" else "Folded" },
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Text(greeting(now.hour), Modifier.weight(1f).semantics { heading() }, style = Type.card)
            // The press says it already.
            Text(if (isOpen) "Fold" else "Open", Modifier.clearAndSetSemantics { }, color = colors.muted, style = Type.muted)
        }
        if (!isOpen) return@Card
        Line(Sign.BELL, if (home.waiting == 0) "Nothing needs you" else things(home.waiting, "thing needs you", "things need you"), { nav.over(SheetKind.NEEDS) })
        Line(Sign.CLOCK, if (home.working == 0) "No agent is working" else things(home.working, "agent is working", "agents are working"), null)
        Line(Sign.CHECK, things(today, "task finished today", "tasks finished today"), { nav.go(Tab.TASKS) }, isLast = true)
    }
}

@Composable
private fun Earlier(onClick: () -> Unit) = Row(
    Modifier.clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 4.dp),
    Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
) {
    Quiet("Earlier messages")
    SignIcon(Sign.RIGHT, null, 14.dp, colors.muted)
}

/** What a task brought, as in the mock-up: a line to press, beside the words of the agent. */
@Composable
private fun Finished(result: Home.Result, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.padding(start = 40.dp, top = 18.dp).fillMaxWidth().clip(shape).background(colors.card).border(1.dp, colors.line, shape).clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 12.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Chip("Done", Tone.OK)
        Text(lineOf(result.title), Modifier.weight(1f), style = Type.body, maxLines = 1, overflow = TextOverflow.Ellipsis)
        SignIcon(Sign.RIGHT, null, 18.dp)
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
