package app.score.companion.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.lineOf
import app.score.companion.core.task.Chosen
import app.score.companion.core.task.TaskChange
import app.score.companion.core.task.When
import app.score.companion.core.task.WhenForm
import app.score.companion.core.task.chosenOf
import app.score.companion.core.task.formOf
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.model.boxOf
import app.score.companion.voice.rememberDictation
import java.time.LocalDateTime
import java.time.ZoneId

/** What a press on the page of a task asks first. When the task moved on and it isn't possible any more, there is nothing to say yes to. */
@Composable
internal fun TaskSheets(inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) {
    val task = (inside.outcome as? Outcome.There)?.task?.takeIf { it.id == nav.task }
    val zone = ZoneId.systemDefault()
    val kept = inside.kept.find { it.key == nav.about }
    when {
        nav.sheet == SheetKind.WHEN && nav.task == null && kept != null ->
            WhenSheet(formOf(kept.begins, zone), null, inside, now, nav) { presses.yes(kept, it) }
        task == null -> Sheet("Task", nav::close) { Empty("It isn’t here any more.") }
        nav.sheet == SheetKind.WHO -> WhoSheet("Who does it", task, inside, nav) { presses.edit(task, TaskChange(agentId = it.id)) }
        nav.sheet == SheetKind.GIVE && task.move("give") != null ->
            WhoSheet("Give and start", task, inside, nav) { presses.edit(task, TaskChange(agentId = it.id, begins = When())) }
        nav.sheet == SheetKind.WHEN && task.canChange("when") ->
            WhenSheet(formOf(task.start, zone), task.id, inside, now, nav) { presses.edit(task, TaskChange(begins = it)) }
        nav.sheet == SheetKind.WORDS && (nav.about == "comment" || task.move(nav.about) != null) -> WordsSheet(task, nav.about, presses, nav)
        nav.sheet == SheetKind.SURE && task.move(nav.about) != null -> SureSheet(task, nav.about, presses, nav)
        else -> Sheet("Task", nav::close) { Empty("This changed meanwhile, and that isn’t possible any more.") }
    }
}

/** A row to choose one of several. */
@Composable
internal fun PickRow(title: String, under: String?, agent: Agent?, isOn: Boolean, isLast: Boolean, onPick: () -> Unit) =
    ListRow(isLast, Modifier.selectable(isOn, role = Role.RadioButton, onClick = onPick)) {
        if (agent != null) Face(agent, 30.dp)
        TwoLines(title, under)
        if (isOn) SignIcon(Sign.CHECK, null, 20.dp, colors.violetInk)
    }

@Composable
private fun WhoSheet(title: String, task: TaskDetail, inside: Inside, nav: Nav, onPick: (Agent) -> Unit) = Sheet(title, nav::close) {
    val (can, cant) = inside.agents.values.filter { nav.sheet != SheetKind.GIVE || it.id != task.agentId }.partition { it.noTasks == null }
    if (can.isEmpty()) Empty("No agent can take a task now.")
    else Card(padding = PaddingValues(horizontal = 16.dp, vertical = 4.dp)) {
        can.forEachIndexed { n, agent ->
            PickRow(nameOf(agent), lineOf(agent.role).ifEmpty { null }, agent, agent.id == task.agentId, n == can.lastIndex) {
                nav.close()
                if (agent.id != task.agentId) onPick(agent)
            }
        }
    }
    for (agent in cant) Quiet("${nameOf(agent)}: ${lineOf(agent.noTasks.orEmpty())}", Modifier.padding(start = 4.dp, top = 8.dp))
}

/** `own`: the task itself, for it can't wait for itself; null: one that this phone still keeps. */
@Composable
private fun WhenSheet(first: WhenForm, own: String?, inside: Inside, now: LocalDateTime, nav: Nav, onChosen: (When) -> Unit) = Sheet("When does it start?", nav::close) {
    var form by remember { mutableStateOf(first) }
    val zone = ZoneId.systemDefault()
    WhenFields(form, inside, now, own) { form = it }
    val chosen = chosenOf(form, now.atZone(zone).toInstant(), zone)
    if (chosen is Chosen.Not) Quiet(chosen.problem, Modifier.padding(start = 4.dp, top = 8.dp))
    Button("Save", {
        nav.close()
        (chosen as? Chosen.Good)?.let { onChosen(it.begins) }
    }, Modifier.fillMaxWidth().padding(top = 16.dp), ButtonLook.INK, isOn = chosen is Chosen.Good)
}

/** What it is, what stands in the empty box, and the button; the words of the web. */
private fun wordsFor(action: String) = when (action) {
    "answer" -> Triple("Your answer", "Write your own answer", "Send")
    "request_changes" -> Triple("Ask for a change", "What should change", "Send")
    else -> Triple("Comment", "Words for its agent and for you", "Add")
}

private const val LONGEST = 2_000

@Composable
private fun WordsSheet(task: TaskDetail, action: String, presses: Presses, nav: Nav) = Sheet(wordsFor(action).first, nav::close) {
    val (says, hint, send) = wordsFor(action)
    val text = presses.reply(boxOf(task.id, action))
    val dictation = rememberDictation()
    if (action == "request_changes") Quiet("Its agent goes on where it stopped.", Modifier.padding(start = 4.dp, bottom = 10.dp))
    SpokenField(text, says, dictation, hint, least = 3, most = 8)
    Heard(dictation)
    val words = text.text.toString().trim()
    if (words.length > LONGEST) Quiet("Too long: ${words.length - LONGEST} letters more than fit.", Modifier.padding(start = 4.dp, top = 8.dp))
    Button(send, {
        dictation?.stop()
        nav.close()
        presses.act(task, action, words)
    }, Modifier.fillMaxWidth().padding(top = 14.dp).imePadding(), ButtonLook.INK, isOn = words.isNotEmpty() && words.length <= LONGEST)
}

@Composable
private fun SureSheet(task: TaskDetail, action: String, presses: Presses, nav: Nav) {
    val (question, no, yes) = when (action) {
        "stop" -> Triple("Stop the work and move it to To do?", "Keep working", "Stop and move")
        "archive" -> Triple("Archive this task?", "Keep it", "Archive task")
        else -> Triple("${task.move(action)?.label?.let { lineOf(it, 60) }}?", "Not now", "Yes")
    }
    Sheet(question, nav::close) {
        if (action == "archive") Text("It leaves the board. Its history is kept.", Modifier.padding(start = 4.dp, bottom = 16.dp), color = colors.muted, style = Type.body)
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
            Button(no, nav::close, Modifier.weight(1f))
            Button(yes, { nav.close(); presses.act(task, action) }, Modifier.weight(1f), ButtonLook.INK)
        }
    }
}
