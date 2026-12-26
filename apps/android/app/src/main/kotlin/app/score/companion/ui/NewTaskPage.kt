package app.score.companion.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.talk.LONGEST_SHARED
import app.score.companion.core.task.Chosen
import app.score.companion.core.task.LONGEST_TITLE
import app.score.companion.core.task.chosenOf
import app.score.companion.core.task.words
import app.score.companion.model.Inside
import app.score.companion.model.NOBODY
import app.score.companion.model.chosenAgent
import app.score.companion.voice.rememberDictation
import java.time.LocalDateTime
import java.time.ZoneId

/** What needs doing, who does it, and when it starts. What stands here stays when the person leaves it. */
@Composable
fun NewTaskPage(inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) = Column(Modifier.fillMaxSize()) {
    val box = presses.newTask
    val dictation = rememberDictation()
    PageBar("New task", nav::back, Sign.CLOSE) { if (!box.isEmpty) Small("Clear", box::clear, Modifier.padding(horizontal = 8.dp)) }
    Body {
        ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
        Label("What needs doing", top = 6.dp)
        SpokenField(box.title, "What needs doing", dictation, "For example: compare three hosting plans", least = 2, most = 4)
        Label("More about it, if it needs more words")
        SpokenField(box.text, "More about it", dictation, "What it should have at the end, and what to look out for", least = 3, most = 10)
        Heard(dictation)
        val shared = box.form.shared
        if (shared != null) {
            Label("From another app, not written by you")
            Card(padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)) { SelectionContainer { Text(textOf(shared, LONGEST_SHARED), color = colors.soft, style = Type.muted) } }
        }
        Label("Who does it")
        val agent = chosenAgent(box, inside)
        Who(inside, agent) { box.form = box.form.copy(agentId = it?.id ?: NOBODY) }
        Label("When does it start?")
        if (shared == null) WhenFields(box.form.begins, inside, now) { box.form = box.form.copy(begins = it) }
        else Quiet("When you start it. Words of another app start nothing by themselves: open the task, read it, then press Start.", Modifier.padding(start = 4.dp))
        val zone = ZoneId.systemDefault()
        val chosen = chosenOf(box.form.begins, now.atZone(zone).toInstant(), zone)
        val under = when {
            agent == null && shared != null -> "Choose who does it."
            agent == null && chosen is Chosen.Good && chosen.begins.startsAlone -> "Choose who does it, or start it yourself later."
            chosen is Chosen.Not -> chosen.problem
            chosen is Chosen.Good && chosen.begins.after == null && chosen.begins.at == null -> null
            else -> (chosen as Chosen.Good).begins.words(now, zone) { id -> inside.tasks?.find { it.id == id }?.key ?: "another task" }
        }
        if (under != null) Quiet(under, Modifier.padding(start = 4.dp, top = 8.dp))
        val check = box.form.check ?: inside.check
        val checkWords = if (check == null) "Score’s settings weren’t read yet. They decide, unless you choose here" else "It counts as done when you say so"
        SwitchRow("I want to check the result", checkWords, check == true, true) { box.form = box.form.copy(check = it) }
        val isReady = box.title.text.isNotBlank() && box.title.text.length <= LONGEST_TITLE && under?.startsWith("Choose") != true && chosen is Chosen.Good
        Button("Create task", {
            dictation?.stop()
            presses.create()
            nav.back()
        }, Modifier.fillMaxWidth().padding(top = 14.dp), ButtonLook.INK, isOn = isReady)
        Spacer(Modifier.imePadding().windowInsetsBottomHeight(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)))
    }
}

/** Those that may take one now; of the others why not. */
@Composable
private fun Who(inside: Inside, chosen: Agent?, onPick: (Agent?) -> Unit) = Column {
    val (can, cant) = inside.agents.values.partition { it.noTasks == null }
    Choices {
        for (agent in can) Choice(nameOf(agent), agent.id == chosen?.id, { onPick(agent) }) { Face(agent, 24.dp) }
        Choice("Nobody yet", chosen == null, { onPick(null) })
    }
    if (inside.agents.isEmpty()) Quiet("Score wasn’t reached yet, so this phone doesn’t know who can do it. Choose “I start it myself”, and give it to somebody later.", Modifier.padding(start = 4.dp, top = 8.dp))
    for (agent in cant) Quiet("${nameOf(agent)}: ${lineOf(agent.noTasks.orEmpty())}", Modifier.padding(start = 4.dp, top = 8.dp))
}
