package app.score.companion.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.input.rememberTextFieldState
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
import app.score.companion.core.api.Task
import app.score.companion.core.api.lineOf
import app.score.companion.core.task.Begins
import app.score.companion.core.task.Filter
import app.score.companion.core.task.MOST_BEFORE
import app.score.companion.core.task.WhenForm
import app.score.companion.core.task.filtered
import app.score.companion.core.task.shortCuts
import app.score.companion.model.Inside
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private val DAY = DateTimeFormatter.ofPattern("EEE, d MMM yyyy", Locale.ENGLISH)

/** When a task starts, as on Score's own page: now, at a time, after others, both, or when the person starts it. `own`: the task itself. */
@Composable
fun WhenFields(form: WhenForm, inside: Inside, now: LocalDateTime, own: String? = null, onChange: (WhenForm) -> Unit) = Column {
    Choices {
        for (one in Begins.entries) Choice(one.label, form.begins == one, { onChange(form.copy(begins = one, both = false)) })
    }
    // What was chosen first stands first.
    if (form.begins == Begins.AFTER) Before(form, inside, own, onChange)
    if (form.hasTime) Time(form, now, onChange)
    if (form.begins == Begins.TIME && form.both) Before(form, inside, own, onChange)
    if (form.hasTime || form.hasTasks) {
        val (more, less) = if (form.begins == Begins.TIME) "+ Also wait for other tasks" to "Without other tasks" else "+ Also not before a time" to "Without a time"
        Small(if (form.both) less else more, { onChange(form.copy(both = !form.both)) })
    }
}

@Composable
private fun Time(form: WhenForm, now: LocalDateTime, onChange: (WhenForm) -> Unit) = Column(Modifier.padding(top = 12.dp)) {
    Choices {
        for ((label, at) in shortCuts(now)) Choice(label, form.at(at) == form, { onChange(form.at(at)) })
    }
    val context = LocalContext.current
    val begin = shortCuts(now).first().second
    var open by remember { mutableStateOf<android.app.Dialog?>(null) }
    // A window of its own. It goes with these lines, or it would stand over the lock and still change something.
    DisposableEffect(Unit) { onDispose { open?.dismiss() } }
    fun ask(dialog: android.app.Dialog) {
        open?.dismiss()
        open = dialog.apply { show() }
    }
    Card(Modifier.padding(top = 10.dp), padding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)) {
        ListRow(false, Modifier.clickable(role = Role.Button) {
            val day = form.day ?: begin.toLocalDate()
            ask(DatePickerDialog(context, { _, y, m, d -> onChange(form.copy(date = "%04d-%02d-%02d".format(Locale.ROOT, y, m + 1, d))) }, day.year, day.monthValue - 1, day.dayOfMonth))
        }) {
            TwoLines("Day", null)
            Quiet(form.day?.let(DAY::format) ?: "Choose")
        }
        ListRow(true, Modifier.clickable(role = Role.Button) {
            val time = form.clock ?: LocalTime.of(9, 0)
            ask(TimePickerDialog(context, { _, h, m -> onChange(form.copy(time = "%02d:%02d".format(Locale.ROOT, h, m))) }, time.hour, time.minute, true))
        }) {
            TwoLines("Time", null)
            Quiet(form.time.ifEmpty { "Choose" })
        }
    }
}

/** What is chosen stands first; of the others a few, and more with the words that are looked for. */
private const val SOME = 6

@Composable
private fun Before(form: WhenForm, inside: Inside, own: String?, onChange: (WhenForm) -> Unit) = Column(Modifier.padding(top = 12.dp), Arrangement.spacedBy(8.dp)) {
    val words = rememberTextFieldState()
    val open = remember(inside.tasks, own) { inside.tasks.orEmpty().filter { it.column != "done" && it.id != own } }
    val chosen = form.after.map { id -> id to inside.tasks?.find { it.id == id } }
    val others = filtered(open, Filter(words = words.text.toString()), inside.agents).filter { it.id !in form.after }
    if (open.size > SOME) Field(words, "Find a task", Modifier.fillMaxWidth(), most = 1)
    Card(padding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)) {
        for ((id, task) in chosen) Pick(task, true) { onChange(form.copy(after = form.after - id)) }
        for (task in others.take(SOME)) Pick(task, false) { if (form.after.size < MOST_BEFORE) onChange(form.copy(after = form.after + task.id)) }
        if (open.isEmpty() && chosen.isEmpty()) Quiet("No other task is open.", Modifier.padding(vertical = 14.dp))
        else if (others.size > SOME) Quiet("${others.size - SOME} more. Find one by its words.", Modifier.padding(vertical = 10.dp))
    }
    if (form.after.size >= MOST_BEFORE) Quiet("That is the most: $MOST_BEFORE tasks.")
    SwitchRow("Also when one went wrong", "Or still waits for your look", form.rule == "ended", true) { onChange(form.copy(rule = if (it) "ended" else "done")) }
}

@Composable
private fun Pick(task: Task?, isOn: Boolean, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(isOn, role = Role.Checkbox) { onClick() }.heightIn(min = 52.dp).padding(vertical = 8.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Tick(isOn)
    Column(Modifier.weight(1f)) {
        Text(task?.let { lineOf(it.title) } ?: "A task that isn’t on the board any more", style = Type.body)
        if (task != null) Quiet(lineOf(task.key, 20))
    }
}
