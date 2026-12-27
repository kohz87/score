package app.score.companion.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.keptOrder
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Need
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.Question
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import app.score.companion.model.noticeIdOf
import java.time.LocalDateTime
import kotlinx.coroutines.launch

/** Newest first, as in Score's own bell; what has no time comes after it, in Score's order. */
fun newestFirst(items: List<WaitingItem>): List<WaitingItem> = items.sortedByDescending { (it as? Approval)?.at ?: (it as? Question)?.at ?: "" }

/** By chat, in the order of the newest thing in each. What is in no chat, or in one the app doesn't know, stands together. */
fun byChat(items: List<WaitingItem>, inside: Inside): List<Pair<String?, List<WaitingItem>>> {
    val names = inside.chats.orEmpty().associate { it.id to lineOf(it.name, 80) }
    return items.groupBy { item -> item.chatId?.takeIf(names::containsKey) }.map { (chat, all) -> chat?.let(names::get) to all }
}

/** What waits, and its answers. While it is open nothing in it changes places, so that no press lands on another card. */
@Composable
fun NeedsSheet(inside: Inside, presses: Presses, now: LocalDateTime, nav: Nav) {
    // A task has no time, so it would stand behind everything older: the one that the person came for stands first.
    var order by remember { mutableStateOf(inside.waiting.filter { it !is Approval && it !is Question }.map(::noticeIdOf).filter { it == inside.cameFor?.id }) }
    val all = inside.waiting.associateBy(::noticeIdOf)
    val ids = keptOrder(order, newestFirst(inside.waiting).map(::noticeIdOf))
    if (ids != order) order = ids
    val scroll = rememberScrollState()
    Sheet(if (all.isEmpty()) "Nothing needs you" else "Needs you", nav::close, scroll) {
        val sections = byChat(ids.mapNotNull(all::get), inside)
        for ((chat, items) in sections) {
            if (sections.size > 1 || chat != null) Section(chat ?: "Other")
            for (item in items) key(noticeIdOf(item)) { CameHere(noticeIdOf(item), inside, presses, scroll) { modifier -> Waits(item, inside, presses, now, nav, modifier) } }
        }
        ToldOfApp(inside, presses, nav)
    }
}

/** The card that a notification was about comes to the top. It jumps there, and until it stands there nothing counts as seen (`Seen.kt`). */
@Composable
private fun CameHere(id: String, inside: Inside, presses: Presses, scroll: ScrollState, card: @Composable (Modifier) -> Unit) {
    val scope = rememberCoroutineScope()
    card(
        if (inside.cameFor?.id != id) Modifier else Modifier.onGloballyPositioned { at ->
            scope.launch {
                scroll.scrollTo(at.positionInParent().y.toInt())
                // The next picture lays it out there; after that it stands.
                repeat(2) { withFrameNanos { } }
                presses.arrived()
            }
        },
    )
}

@Composable
private fun Waits(item: WaitingItem, inside: Inside, presses: Presses, now: LocalDateTime, nav: Nav, modifier: Modifier) = Box(modifier) {
    when (item) {
        is Question -> QuestionCard(item, inside, presses)
        is Approval -> ApprovalCard(item, inside, presses, now)
        // One sentence for TalkBack.
        else -> Card(Modifier.padding(bottom = 12.dp).semantics(mergeDescendants = true) { }, waits = true) {
            val other = item as? OtherWaiting
            Text(other?.let { lineOf(it.text) } ?: "Something new waits", style = Type.card)
            val under = other?.task?.let { listOfNotNull(lineOf(it.title), it.said).joinToString("\n") }?.let { textOf(it, 600) }
            if (!under.isNullOrEmpty()) Text(under, Modifier.padding(top = 6.dp), color = colors.soft, style = Type.muted)
            other?.task?.need?.let { Choices(it) }
            val task = other?.taskId
            if (task == null) Quiet(other?.where?.let { textOf(it, 400) }?.ifEmpty { null } ?: "Answer it in Score on the web.", Modifier.padding(top = 10.dp))
            else Button("Open the task", { nav.task(task) }, Modifier.fillMaxWidth().padding(top = 12.dp), ButtonLook.YOU)
            item.chatId?.let { chat -> Button("Open the chat", { nav.chat(ChatKey(chat)) }, Modifier.fillMaxWidth().padding(top = 10.dp)) }
        }
    }
}

/** What its agent offers as an answer, and what the person can do: the labels of the web's buttons. They are pressed on the page of the task. */
@Composable
private fun Choices(need: Need) {
    val (answers, ways) = listOf(need.choices, need.buttons.map { it.label }).map { all -> all.joinToString(" · ") { lineOf(it, 200) } }
    if (answers.isNotEmpty()) Text("It offers: $answers", Modifier.padding(top = 6.dp), style = Type.muted)
    if (ways.isNotEmpty()) Text("You can choose: $ways", Modifier.padding(top = 6.dp), style = Type.muted)
}
