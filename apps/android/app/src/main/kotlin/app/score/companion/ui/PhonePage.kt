package app.score.companion.ui

import android.app.TimePickerDialog
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.net.Place
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import java.util.Locale

internal val RowsPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)

/** You › This phone: the link, what may interrupt, and safety. */
@Composable
fun PhonePage(inside: Inside, presses: Presses, onBack: () -> Unit, onSheet: (SheetKind) -> Unit) {
    PageBar("This phone", onBack)
    Body {
        val here = inside.connection as? Connection.Here
        if (here == null) ConnectionStrip(inside, presses) { onSheet(SheetKind.AGAIN) } else LinkedCard(here.place, inside)
        val settings = inside.device?.settings
        if (settings != null) {
            Section("May interrupt me")
            Card(padding = RowsPadding) {
                SwitchRow("Something needs me", "Approvals and questions", settings.waits, false) { on -> presses.change { it.copy(waits = on) } }
                SwitchRow("A task is finished", "With its result", settings.done, false) { on -> presses.change { it.copy(done = on) } }
                SwitchRow("Every message of an agent", "Usually too many", settings.messages, false) { on -> presses.change { it.copy(messages = on) } }
                PressRow("How this phone is told", wayWords(inside), Sign.RIGHT, isLast = true) { onSheet(SheetKind.TELL) }
            }
        }
        Section("Safety")
        Card(padding = RowsPadding) {
            if (settings != null) {
                SwitchRow("Hide details in notifications", "They say only that something waits, locked or not", settings.hideDetails, false) { on ->
                    presses.change { it.copy(hideDetails = on) }
                }
                val quiet = settings.quiet
                PressRow("Quiet hours", if (quiet.on) "${quiet.from} to ${quiet.to}" else "Off", Sign.CLOCK) { onSheet(SheetKind.QUIET) }
            }
            if (inside.canLock) PressRow("Lock this app", lockWords(inside.lockAfterMinutes), Sign.RIGHT) { onSheet(SheetKind.LOCK) }
            // Nothing to choose here, so nothing to press.
            else ListRow(false) { TwoLines("Lock this app", "This phone has no screen lock, so anybody who holds it can open Score") }
            ListRow(true, Modifier.clickable(role = Role.Button) { onSheet(SheetKind.UNLINK) }) { TwoLines("Unlink this phone", null, colors.bad) }
        }
        Section("This app")
        Card(padding = RowsPadding) { ThisApp(inside, onSheet) }
    }
}

@Composable
internal fun LinkedCard(place: Place, inside: Inside) = Card {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        SignIcon(Sign.CHECK, null, 26.dp, colors.ok)
        val where = if (place == Place.HOME) "Private connection" else "Away from home, private connection"
        TwoLinesOfCard("Linked to your Score", "$where, checked at ${inside.readAt?.let(::clock) ?: "–"}")
    }
    if (inside.device?.approves == false) Text(
        "This phone can’t approve: it had no way to ask who holds it when it was linked. Set up a screen lock and a fingerprint, then unlink it and link it again.",
        Modifier.padding(top = 10.dp), color = colors.muted, style = Type.muted,
    )
}

@Composable
private fun RowScope.TwoLinesOfCard(title: String, under: String) =
    Column(Modifier.weight(1f)) {
        Text(title, style = Type.card)
        Text(under, color = colors.muted, style = Type.muted)
    }

@Composable
internal fun PressRow(title: String, under: String, sign: Sign, isLast: Boolean = false, onClick: () -> Unit) =
    ListRow(isLast, Modifier.clickable(role = Role.Button, onClick = onClick)) {
        TwoLines(title, under)
        SignIcon(sign, null, tint = colors.muted)
    }

private fun lockWords(minutes: Int) = if (minutes == 0) "Each time you leave it" else "After $minutes minutes away"

@Composable
fun LockSheet(inside: Inside, presses: Presses, onClose: () -> Unit) = Sheet("Lock this app", onClose) {
    Text(
        "Then it asks for your fingerprint, your face or the phone’s PIN.",
        Modifier.padding(start = 4.dp, bottom = 10.dp), color = colors.muted, style = Type.muted,
    )
    Card(Modifier.selectableGroup(), padding = RowsPadding) {
        val all = LinkRecord.LOCK_CHOICES
        for (minutes in all) {
            val isOn = minutes == inside.lockAfterMinutes
            ListRow(minutes == all.last(), Modifier.selectable(isOn, role = Role.RadioButton) { presses.lockAfter(minutes); onClose() }) {
                TwoLines(lockWords(minutes), null)
                if (isOn) SignIcon(Sign.CHECK, null, tint = colors.violet)
            }
        }
    }
}

@Composable
fun QuietSheet(inside: Inside, presses: Presses, onClose: () -> Unit) = Sheet("Quiet hours", onClose) {
    val quiet = inside.device?.settings?.quiet ?: return@Sheet
    Card(padding = RowsPadding) {
        SwitchRow("Quiet at night", "Notifications come without a sound", quiet.on, false) { on -> presses.change { it.copy(quiet = it.quiet.copy(on = on)) } }
        TimeRow("From", quiet.from, false) { time -> presses.change { it.copy(quiet = it.quiet.copy(from = time)) } }
        TimeRow("To", quiet.to, true) { time -> presses.change { it.copy(quiet = it.quiet.copy(to = time)) } }
    }
    if (quiet.on && quiet.from == quiet.to) Text(
        "Both times are the same, so it is never quiet.", Modifier.padding(start = 4.dp, top = 10.dp), color = colors.bad, style = Type.muted,
    )
}

/** The phone's own clock face to choose with: everybody knows it, and TalkBack does too. */
@Composable
private fun TimeRow(label: String, time: String, isLast: Boolean, onTime: (String) -> Unit) {
    val context = LocalContext.current
    var open by remember { mutableStateOf<TimePickerDialog?>(null) }
    // It is a window of its own. It goes with this row, or it would stand over the lock and still change something.
    DisposableEffect(Unit) { onDispose { open?.dismiss() } }
    ListRow(isLast, Modifier.clickable(role = Role.Button) {
        val (hour, minute) = time.split(":").map(String::toInt)
        open?.dismiss()
        open = TimePickerDialog(context, { _, h, m -> onTime("%02d:%02d".format(Locale.ROOT, h, m)) }, hour, minute, true).apply { show() }
    }) {
        TwoLines(label, null)
        Text(time, color = colors.muted, style = Type.body)
    }
}

@Composable
fun UnlinkSheet(presses: Presses, inside: Inside, onClose: () -> Unit) = AskSheet(
    "Unlink this phone?", "Score lets it in no more, and the phone forgets its keys and where your Score is. Your agents, chats and tasks stay as they are.",
    inside, "Unlink", presses::unlink, onClose,
)

@Composable
fun LinkAgainSheet(presses: Presses, inside: Inside, onClose: () -> Unit) = AskSheet(
    "Link this phone again?", "The phone forgets its link first. Then you scan a new code: in Score, under Settings › Devices.", inside, "Link again", presses::linkAgain, onClose,
)

/** What goes with the link, before it goes. */
fun lossOf(inside: Inside): String? = listOfNotNull(lettersOf(inside), notesOf(inside)).joinToString(" ").ifEmpty { null }

private fun notesOf(inside: Inside): String? = when {
    inside.cantReadNotes -> "Notes may wait on this phone that aren’t in Score yet; it can’t read them now. They would be lost."
    inside.unsavedNotes == 0 -> null
    inside.unsavedNotes == 1 -> "1 note isn’t in Score yet. What you wrote on it would be lost."
    else -> "${inside.unsavedNotes} notes aren’t in Score yet. What you wrote on them would be lost."
}

private fun lettersOf(inside: Inside): String? = when {
    // On the screen that can't read the link nobody has looked yet.
    inside.cantReadLetters || inside.connection == Connection.Connecting && inside.readAt == null && inside.letters.isEmpty() ->
        "Messages may wait on this phone that weren’t sent yet; it can’t read them now. They would be lost."
    inside.letters.isEmpty() && inside.kept.isEmpty() -> null
    inside.kept.isNotEmpty() -> "${listOf(things(inside.letters.size, "message", "messages"), things(inside.kept.size, "new task", "new tasks")).drop(if (inside.letters.isEmpty()) 1 else 0).joinToString(" and ")} on this phone aren’t in Score yet. They would be lost."
    inside.letters.size == 1 -> "1 message waits to be sent. It would be lost."
    else -> "${inside.letters.size} messages wait to be sent. They would be lost."
}

@Composable
private fun AskSheet(title: String, words: String, inside: Inside, yes: String, onYes: () -> Unit, onClose: () -> Unit) = Sheet(title, onClose) {
    lossOf(inside)?.let { Text(it, Modifier.padding(start = 4.dp, bottom = 10.dp), color = colors.bad, style = Type.strong) }
    Text("$words What stands in the boxes goes too.", Modifier.padding(start = 4.dp, bottom = 16.dp), color = colors.muted, style = Type.body)
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        Button("Keep it", onClose, Modifier.weight(1f))
        Button(yes, { onClose(); onYes() }, Modifier.weight(1f), ink = colors.bad)
    }
}
