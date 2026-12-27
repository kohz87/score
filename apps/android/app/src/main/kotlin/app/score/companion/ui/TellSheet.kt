package app.score.companion.ui

import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.score.companion.core.keep.Way
import app.score.companion.model.Inside

/** The label, and what each costs and can't do. The numbers are in docs/ANDROID.md, "Told in good time". */
private val Way.words: Pair<String, String>
    get() = when (this) {
        Way.AT_ONCE -> "At once" to "Stays connected to your Score, with a quiet line among your notifications. Uses some battery all day, and hardly any data."
        Way.NOW_AND_THEN -> "Now and then" to "Looks about every 15 minutes, and less often while the phone lies still. Uses less battery."
        Way.NOT -> "Not on this phone" to "You see it when you open Score."
    }

/** Under the switches: how it reaches this phone. */
fun wayWords(inside: Inside): String {
    val way = inside.way ?: return "Not chosen yet"
    return if (way != Way.NOT && !inside.tell.mayShow) "The phone doesn’t show Score’s notifications" else way.words.first
}

@Composable
fun TellSheet(inside: Inside, presses: Presses, onClose: () -> Unit) = Sheet("How this phone is told", onClose) {
    val context = LocalContext.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { presses.lookAtRights() }
    Card(Modifier.selectableGroup(), padding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)) {
        for (way in Way.entries) {
            val isOn = way == inside.way
            ListRow(way == Way.entries.last(), Modifier.selectable(isOn, role = Role.RadioButton) {
                presses.tellBy(way)
                if (way != Way.NOT && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !context.mayShowNotifications) ask.launch(NOTIFICATIONS)
            }) {
                TwoLines(way.words.first, way.words.second)
                if (isOn) SignIcon(Sign.CHECK, null, tint = colors.violet)
            }
        }
    }
    val tell = inside.tell
    if (inside.way == null || inside.way == Way.NOT) return@Sheet
    if (!tell.mayShow) Hint("This phone doesn’t show notifications of Score, so you won’t see any.", "Phone settings") { context.openNotificationSettings() }
    if (tell.isForbidden) Hint("This phone forbids Score to run while you don’t look at it.", "Phone settings") { context.openAppSettings() }
    else if (tell.isHeldBack) Hint(
        "This phone saves battery with Score: while it lies still, something may come late. In its list you can take Score out of that.", "Open the list",
    ) { context.openBatterySettings() }
}

@Composable
private fun Hint(words: String, button: String, onClick: () -> Unit) = Card(Modifier.padding(top = 12.dp)) {
    Text(words, style = Type.body)
    Button(button, onClick, Modifier.padding(top = 12.dp))
}

/** On Home until the person has chosen: before that nothing runs and nothing is asked for. */
@Composable
fun TellCard(presses: Presses, onChoose: () -> Unit) = Card(Modifier.padding(bottom = 12.dp)) {
    Text("Should this phone tell you when something needs you?", style = Type.card)
    Text("You choose how, and can change it under You › This phone at any time. Until then nothing runs while you don’t look.", Modifier.padding(top = 4.dp), color = colors.muted, style = Type.muted)
    Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
        Button("No", { presses.tellBy(Way.NOT) }, Modifier.weight(1f))
        Button("Choose", onChoose, Modifier.weight(1f), ButtonLook.INK)
    }
}
