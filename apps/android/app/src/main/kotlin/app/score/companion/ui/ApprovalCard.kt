package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.hasDisguise
import app.score.companion.core.answer.jobWords
import app.score.companion.core.answer.whyNotHere
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.Inside
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import kotlinx.coroutines.delay

/** The words of others as they are, for the finger says yes to all of them. With a disguise in them no yes is possible, and they are shown without it. */
internal fun whole(text: String) = if (hasDisguise(text)) textOf(text, 20_000) else text

private val Code = Type.under.copy(fontFamily = FontFamily.Monospace)

/** The time, and before or after today its day too: "asked at 09:10", "asked on 24 Dec, 09:10". */
private fun timeOf(at: String?, now: LocalDateTime, today: String, otherDay: String): String? = try {
    at?.takeIf(String::isNotEmpty)?.let(Instant::parse)?.let { then ->
        val isToday = then.atZone(ZoneId.systemDefault()).toLocalDate() == now.toLocalDate()
        if (isToday) "$today ${clock(then)}" else "$otherDay ${whenSaid(then, now)}, ${clock(then)}"
    }
} catch (_: DateTimeException) { null }

/**
 * Everything that Score's own card shows, whole and unfolded. Each piece counts as read when all of it stood on the screen, from its first
 * line to its last, and only after the last of them the yes can be pressed.
 */
@Composable
fun ApprovalCard(card: Approval, inside: Inside, presses: Presses, now: LocalDateTime, modifier: Modifier = Modifier) = Card(modifier.padding(bottom = 12.dp), waits = true) {
    // Another card under the same id is looked at anew, also where nothing of it moved.
    key(card.digest, card.forJob) { Whole(card, inside, presses, now) }
}

@Composable
private fun ColumnScope.Whole(card: Approval, inside: Inside, presses: Presses, now: LocalDateTime) {
    // What is on its way from the model comes a moment later than the card.
    val review = inside.reviews[card.id]?.takeIf { it.digest == card.digest } ?: Review.of(card)
    val whyNot = remember(card) { whyNotHere(card) }
    val forJob = remember(card) { jobWords(card) }
    val isSending = card.id in inside.answering
    val list = card.list
    Column(Modifier.seen(card, 0, review, inside, presses).semantics(mergeDescendants = true) { }) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Face(inside.agents[card.agentId], 30.dp)
            Column(Modifier.weight(1f)) {
                Text(whole(card.title), style = Type.card)
                Quiet(listOfNotNull(whole(card.agentName), timeOf(card.at, now, "asked at", "asked on"), timeOf(card.until, now, "until", "until")).joinToString(" · "))
            }
        }
        if (review.isChanged) Text("This changed since you began to read it. Read it again.", Modifier.padding(top = 8.dp), color = colors.bad, style = Type.muted)
        if (card.command.isNotEmpty()) Raised(Modifier.padding(top = 12.dp)) { Text(whole(card.command), style = Code) }
        for (line in card.lines) Text(whole(line), Modifier.padding(top = 8.dp), color = colors.soft, style = Type.muted)
        if (list != null) Quiet("${whole(list.server)} · ${whole(list.tool)}", Modifier.padding(top = 8.dp))
        if (list?.isAskedByServer == true) Quiet("${whole(list.server)} asks this itself. The words are its own.")
    }
    if (list != null) for ((at, call) in list.calls.withIndex()) {
        ListedCall(list, call, call.n in review.ticked, Modifier.seen(card, at + 1, review, inside, presses), whyNot == null, !isSending) { presses.tick(card.id, call.n, it) }
    }
    list?.yes?.let { yes ->
        Raised(Modifier.seen(card, list.calls.size + 1, review, inside, presses).padding(top = 10.dp)) {
            if (yes.question.isNotEmpty()) Text(whole(yes.question), style = Type.strong)
            if (yes.answer.isNotEmpty()) Text(whole(yes.answer), color = colors.soft, style = Type.muted)
            Quiet(if (yes.sends.isEmpty()) "Nothing goes with it." else "What ${whole(list.server)} is sent:")
            if (yes.sends.isNotEmpty()) Text(whole(yes.sends), style = Code)
        }
    }
    val under = when {
        isSending -> "Sending your answer…"
        whyNot != null -> whyNot
        !review.isRead -> READ_FIRST
        list != null && review.ticked.isEmpty() -> "Tick what may be done, or refuse the whole list."
        else -> null
    }
    Under(under, whyNot == null && !review.isRead)
    // Side by side; where large letters would cut a word, one under the other.
    FlowRow(Modifier.fillMaxWidth().padding(top = 14.dp), Arrangement.spacedBy(10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Button("Refuse", { presses.refuse(card.id) }, Modifier.weight(1f), isOn = !isSending, side = 8.dp)
        val yes = if (list != null) "Allow ${review.ticked.size}" else if (forJob != null) "Approve once" else "Approve"
        if (whyNot == null) Button(yes, { presses.approve(card.id) }, Modifier.weight(1f), ButtonLook.YOU, isOn = !isSending && review.yes(card) != null, side = 8.dp)
    }
    if (forJob != null) {
        Box(Modifier.padding(top = 16.dp).fillMaxWidth().height(1.dp).background(colors.line))
        Column(Modifier.seen(card, review.pieces, review, inside, presses).padding(top = 14.dp).semantics(mergeDescendants = true) { }, Arrangement.spacedBy(2.dp)) {
            Text("For the rest of this job", style = Type.muted.copy(fontWeight = FontWeight.SemiBold))
            Text(whole(forJob), color = colors.soft, style = Type.muted)
        }
        Button("Allow for this job", { presses.approve(card.id, forJob = true) }, Modifier.fillMaxWidth().padding(top = 12.dp), ButtonLook.YOU_LINE, isOn = !isSending && review.yesForJob(card) != null)
    }
}

private const val READ_FIRST = "Read all of it first. Then you can say yes."

/**
 * The line over the buttons. Where "Read all of it first" stood before the person's eyes it keeps its room, so that no button moves in the
 * moment in which it can be pressed. A card that stood there whole from the start never shows it, and has no gap.
 */
@Composable
private fun Under(words: String?, hasToRead: Boolean) {
    var keepsRoom by remember { mutableStateOf(false) }
    if (hasToRead) LaunchedEffect(Unit) { delay(SETTLED_MS); keepsRoom = true }
    if (words != null || keepsRoom) Box(Modifier.padding(top = 12.dp)) {
        if (keepsRoom && words != READ_FIRST) Quiet(READ_FIRST, Modifier.alpha(0f).clearAndSetSemantics { })
        if (words != null) Quiet(words)
    }
}

/** By then the sheet stands, and what is on the screen was counted. */
private const val SETTLED_MS = 400L

@Composable
internal fun Raised(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.fillMaxWidth().background(colors.raised, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(4.dp), content = content,
)

/** One call. What it is about, and what a server asks, are words of others: each stands in a place of its own. */
@Composable
private fun ListedCall(list: Calls, call: Calls.Call, isTicked: Boolean, modifier: Modifier, canTick: Boolean, isOn: Boolean, onTick: (Boolean) -> Unit) {
    val hasTick = canTick && call.open
    // While an answer is on its way the box stays where it is: without it the words would stand otherwise, and count as not read.
    val ticks = if (hasTick) Modifier.toggleable(isTicked, enabled = isOn, role = Role.Checkbox, onValueChange = onTick) else Modifier.semantics(mergeDescendants = true) { }
    Row(modifier.padding(top = 10.dp).fillMaxWidth().then(ticks).heightIn(min = 48.dp), Arrangement.spacedBy(12.dp)) {
        if (hasTick) Box(Modifier.padding(top = 10.dp)) { Tick(isTicked) }
        Raised(Modifier.weight(1f)) {
            for (name in call.names) {
                Words(name.what, Type.strong)
                name.who?.let { Words(it) }
                name.day?.let { Quiet(whole(it)) }
            }
            for (one in call.args) Words("${one.name}: ${one.value}")
            Text(whole(call.shown), color = colors.muted, style = Code)
            call.said?.let { said ->
                Quiet("${lineOf(list.server, 60)} asks:", Modifier.padding(top = 6.dp))
                Text("“${whole(said)}”", style = Type.body)
            }
            if (!call.open) Quiet("No longer waits")
        }
    }
}

@Composable
private fun Words(text: String, style: TextStyle = Type.muted) = Text(whole(text), color = if (style == Type.strong) colors.ink else colors.soft, style = style)
