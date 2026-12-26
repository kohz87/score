package app.score.companion.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Text
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.answer.StartReview
import app.score.companion.core.answer.startButtons
import app.score.companion.core.answer.whyNotStarted
import app.score.companion.core.api.StartCard
import app.score.companion.core.api.timeWords
import app.score.companion.model.Inside
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * All that an agent gets when its work is started, whole and unfolded, for the finger says yes to exactly that. As with an approval, a piece
 * counts as read when all of it stood on the screen, from its first line to its last, and the button works only after the last of them.
 */
internal fun LazyListScope.startCard(card: StartCard, inside: Inside, presses: Presses, isBusy: Boolean, isCovered: Boolean, now: LocalDateTime) {
    val review = inside.starting?.takeIf { it.digest == card.digest } ?: StartReview.of(card)
    val zone = ZoneId.systemDefault()
    // Another card is looked at anew, also where nothing of it moved.
    item("start head") { key(card.digest) {
        Box(Modifier.seen(card, 0, review, isCovered, presses).partOfCard(isFirst = true, isLast = false).padding(start = 16.dp, top = 16.dp, end = 16.dp)) {
            Column {
                Column(Modifier.semantics(mergeDescendants = true) { }, Arrangement.spacedBy(6.dp)) {
                    Text(if (card.kind == "late") "It waits for your yes, late" else "It waits for your Start", style = Type.card)
                    if (review.isChanged) Text("This changed since you began to read it. Read it again.", color = colors.bad, style = Type.muted)
                    Text(whole(card.why), color = colors.soft, style = Type.body)
                    Quiet("${whole(card.key)} · ${whole(card.title)}")
                    Quiet("${whole(card.agentName)} does it ${card.chatName?.let { "in ${whole(it)}" } ?: "in its own chat"}.")
                    card.late?.let { Quiet("It was due ${timeWords(Instant.parse(it), now, zone)}.") }
                    card.at?.let { Quiet("Not before: ${timeWords(Instant.parse(it), now, zone)}.") }
                    if (card.after.isNotEmpty()) Quiet("It waits for ${card.after.joinToString(", ", transform = ::whole)}${if (card.rule == "ended") ", however they end" else ""}.")
                    if (card.folders.isNotEmpty()) Quiet("Files from outside lie in: ${card.folders.joinToString(", ", transform = ::whole)}.")
                    Text("This is all that ${whole(card.agentName)} gets:", Modifier.padding(top = 8.dp), style = Type.strong)
                }
            }
        }
    } }
    itemsIndexed(card.parts, { n, _ -> "start $n" }) { n, part -> key(card.digest) {
        Column(Modifier.seen(card, n + 1, review, isCovered, presses).partOfCard(isFirst = false, isLast = false).padding(start = 16.dp, top = 10.dp, end = 16.dp)) {
            Raised(Modifier.semantics(mergeDescendants = true) { }) {
                part.from?.let { Quiet(whole(it)) }
                if (part.outside) Text("May hold words from outside", color = colors.youInk, style = Type.under)
                val text = whole(part.text).let { if (part.quoted) "“$it”" else it }
                Text(whole(part.lead) + text, style = Type.body)
            }
        }
    } }
    item("start yes") {
        Column(Modifier.partOfCard(isFirst = false, isLast = true).fillMaxWidth().padding(16.dp), Arrangement.spacedBy(10.dp)) {
            val whyNot = whyNotStarted(card)
            when {
                whyNot != null -> Quiet(whyNot)
                isBusy -> Quiet("Telling Score…")
                !review.isRead -> Quiet("Read to the end first. Then you can start it with your finger.")
            }
            if (whyNot == null) startButtons(card, now, zone).forEachIndexed { n, (isNow, label) ->
                Button(label, { presses.start(card.id, isNow) }, Modifier.fillMaxWidth(), if (n == 0) ButtonLook.YOU else ButtonLook.PLAIN, isOn = !isBusy && review.yes(card, isNow) != null)
            }
        }
    }
}
