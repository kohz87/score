package app.score.companion.model

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.score.companion.core.api.Agent
import app.score.companion.core.task.Chosen
import app.score.companion.core.task.LONGEST_TITLE
import app.score.companion.core.task.LONGEST_WORDS
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskForm
import app.score.companion.core.task.When
import app.score.companion.core.task.chosenOf
import app.score.companion.core.task.toForm
import java.time.ZoneId
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** What the person writes on the page "New task". It stays when they leave it, and when the app locks or ends. */
class TaskBox {
    val title = TextFieldState()
    val text = TextFieldState()
    /** The rest of it; the words stand above. */
    var form by mutableStateOf(TaskForm())
    val isEmpty: Boolean get() = title.text.isBlank() && text.text.isBlank() && form.shared == null
    fun whole() = form.copy(title = title.text.toString(), text = text.text.toString())
    fun put(new: TaskForm) {
        title.setTextAndPlaceCursorAtEnd(new.title)
        text.setTextAndPlaceCursorAtEnd(new.text)
        form = new.copy(title = "", text = "")
    }
    fun clear() {
        title.clearText()
        text.clearText()
        form = TaskForm()
    }
}

/** Why it can't be given a task now, or nobody was chosen yet: the main agent then. */
fun chosenAgent(box: TaskBox, inside: Inside): Agent? =
    if (box.form.agentId == NOBODY) null else (box.form.agentId ?: inside.home?.main?.agentId)?.let(inside.agents::get)?.takeIf { it.noTasks == null }

/** Chosen as such, for without a choice it is the main agent. */
const val NOBODY = ""

/** The tasks that are written here. `Making` takes them to Score. */
class NewTasks(
    private val phone: Phone, private val state: StateFlow<Inside>, private val scope: CoroutineScope, private val say: (String) -> Unit, private val wake: () -> Unit,
) {
    val box = TaskBox()
    private var isFilled = false

    fun fill() {
        if (isFilled) return
        isFilled = true
        if (box.isEmpty) phone.outbox.form?.let(box::put)
        // What waited too long asks for a yes at once, whether Score is there or not.
        scope.launch { troubleOf { phone.outbox.making.askAgain() } }
    }

    suspend fun keep() {
        if (isFilled) troubleOf { phone.outbox.keepForm(box::whole) }?.let(say)
    }

    /** Whether it was stored; from then on it goes by itself. */
    suspend fun create(zone: ZoneId): Boolean {
        val (form, now) = box.whole() to phone.now()
        val title = form.title.trim()
        val agent = chosenAgent(box, state.value)
        val chosen = chosenOf(form.begins, now, zone)
        val problem = when {
            title.isEmpty() -> "Write what needs doing."
            title.length > LONGEST_TITLE -> "The first box is for a short title. Write the rest below it."
            form.text.length > LONGEST_WORDS -> "This is too long for one task. Shorten it."
            chosen is Chosen.Not -> chosen.problem
            agent == null && form.shared != null -> "Choose who does it."
            agent == null && (chosen as Chosen.Good).begins.startsAlone -> "Choose who does it, or “I start it myself”."
            else -> null
        }
        if (problem != null) return false.also { say(problem) }
        val task = NewTask(
            UUID.randomUUID().toString(), title, form.text.trim(), agent?.id, (chosen as Chosen.Good).begins, form.check ?: state.value.check, now.toEpochMilli(), shared = form.shared,
        )
        // First off the page, so that a second press makes no second one.
        box.clear()
        val trouble = troubleOf { phone.outbox.addTask(task) }
        if (trouble != null) {
            box.put(form)
            say("$trouble The task wasn’t made.")
        }
        wake()
        return trouble == null
    }

    /** The person's new yes: as it was, or beginning at another moment. */
    fun again(task: NewTask, begins: When?) {
        scope.launch {
            troubleOf { phone.outbox.making.yes(task.key, begins) }?.let(say)
            wake()
        }
    }

    /** Back on the page, to change it. */
    fun takeBack(task: NewTask, zone: ZoneId) {
        scope.launch {
            if (!box.isEmpty) return@launch say("Another task stands on the page “New task”. Make that one first, or clear it.")
            var taken: NewTask? = null
            troubleOf { taken = phone.outbox.making.takeBack(task.key) }?.let { return@launch say(it) }
            taken?.let { box.put(it.toForm(zone)) } ?: return@launch say("It is on its way, or Score has it already.")
            keep()
        }
    }

    fun forget() {
        box.clear()
        isFilled = true
    }
}
