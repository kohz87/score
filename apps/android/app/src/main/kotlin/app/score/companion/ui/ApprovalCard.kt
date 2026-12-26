package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.hasDisguise
import app.score.companion.core.answer.whyNotHere
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.Inside
import java.time.DateTimeException
import java.time.Instant

/** The words of others as they are, for the finger says yes to all of them. With a disguise in them no yes is possible, and they are shown without it. */
internal fun whole(text: String) = if (hasDisguise(text)) textOf(text, 20_000) else text

private val Code = Type.under.copy(fontFamily = FontFamily.Monospace)

private fun clockOf(at: String?): String? = try { at?.takeIf(String::isNotEmpty)?.let { clock(Instant.parse(it)) } } catch (_: DateTimeException) { null }

/**
 * Everything that Score's own card shows, whole and unfolded. Each piece counts as read when its end stood on the screen, and only after
 * the last of them the yes can be pressed.
 */
@Composable
fun ApprovalCard(card: Approval, inside: Inside, presses: Presses, modifier: Modifier = Modifier) = Card(modifier.padding(bottom = 12.dp), waits = true) {
    // What is on its way from the model comes a moment later than the card.
    val review = inside.reviews[card.id]?.takeIf { it.digest == card.digest } ?: Review.of(card)
    val whyNot = whyNotHere(card)
    val isSending = card.id in inside.answering
    val list = card.list
    Column(Modifier.semantics(mergeDescendants = true) { }) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Face(inside.agents[card.agentId], 30.dp)
            Column(Modifier.weight(1f)) {
                Text(whole(card.title), style = Type.card)
                Quiet(listOfNotNull(whole(card.agentName), clockOf(card.at)?.let { "asked at $it" }, clockOf(card.until)?.let { "until $it" }).joinToString(" · "))
            }
        }
        if (review.isChanged) Text("This changed since you began to read it. Read it again.", Modifier.padding(top = 8.dp), color = colors.bad, style = Type.muted)
        if (card.command.isNotEmpty()) Raised(Modifier.padding(top = 12.dp)) { Text(whole(card.command), style = Code) }
        for (line in card.lines) Text(whole(line), Modifier.padding(top = 8.dp), color = colors.soft, style = Type.muted)
        if (list != null) Quiet("${whole(list.server)} · ${whole(list.tool)}", Modifier.padding(top = 8.dp))
        if (list?.isAskedByServer == true) Quiet("${whole(list.server)} asks this itself. The words are its own.")
    }
    End(card, 0, review, presses)
    if (list != null) for ((at, call) in list.calls.withIndex()) {
        ListedCall(list, call, call.n in review.ticked, if (whyNot == null && !isSending) { on -> presses.tick(card.id, call.n, on) } else null)
        End(card, at + 1, review, presses)
    }
    list?.yes?.let { yes ->
        Raised(Modifier.padding(top = 10.dp)) {
            if (yes.question.isNotEmpty()) Text(whole(yes.question), style = Type.strong)
            if (yes.answer.isNotEmpty()) Text(whole(yes.answer), color = colors.soft, style = Type.muted)
            Quiet(if (yes.sends.isEmpty()) "Nothing goes with it." else "What ${whole(list.server)} is sent:")
            if (yes.sends.isNotEmpty()) Text(whole(yes.sends), style = Code)
        }
        End(card, list.calls.size + 1, review, presses)
    }
    val under = when {
        isSending -> "Sending your answer…"
        whyNot != null -> whyNot
        !review.isRead -> "Read to the end first. Then you can say yes."
        list != null && review.ticked.isEmpty() -> "Tick what may be done, or refuse the whole list."
        else -> null
    }
    if (under != null) Quiet(under, Modifier.padding(top = 12.dp))
    Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
        Button("Refuse", { presses.refuse(card.id) }, Modifier.weight(1f), isOn = !isSending)
        if (whyNot == null) Button(
            if (list == null) "Approve" else "Allow ${review.ticked.size}", { presses.approve(card.id) }, Modifier.weight(1f), ButtonLook.YOU, isOn = !isSending && review.yes(card) != null,
        )
    }
}

@Composable
internal fun Raised(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.fillMaxWidth().background(colors.raised, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(4.dp), content = content,
)

/** The end of a piece, which counts when the screen shows it. What a sheet has scrolled away has no place in the window. */
@Composable
private fun End(card: Approval, piece: Int, review: Review, presses: Presses) = End(piece in review.seen) { presses.saw(card.id, piece) }

@Composable
internal fun End(isSeen: Boolean, onSeen: () -> Unit) =
    Box(Modifier.fillMaxWidth().height(1.dp).onGloballyPositioned { if (!isSeen && it.boundsInWindow().height > 0) onSeen() })

/** One call. What it is about, and what a server asks, are words of others: each stands in a place of its own. */
@Composable
private fun ListedCall(list: Calls, call: Calls.Call, isTicked: Boolean, onTick: ((Boolean) -> Unit)?) {
    val ticks = if (onTick != null && call.open) Modifier.toggleable(isTicked, role = Role.Checkbox, onValueChange = onTick) else Modifier.semantics(mergeDescendants = true) { }
    Row(Modifier.padding(top = 10.dp).fillMaxWidth().then(ticks).heightIn(min = 48.dp), Arrangement.spacedBy(12.dp)) {
        if (onTick != null && call.open) Box(Modifier.padding(top = 10.dp)) { Tick(isTicked) }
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
