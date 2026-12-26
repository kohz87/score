package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Question
import app.score.companion.core.api.textOf
import app.score.companion.model.Inside

/** `.ck` */
@Composable
private fun Tick(isOn: Boolean) = Box(
    Modifier.size(24.dp).clip(RoundedCornerShape(7.dp)).background(if (isOn) colors.violet else Color.Transparent)
        .border(2.dp, if (isOn) colors.violet else colors.muted, RoundedCornerShape(7.dp)),
    Alignment.Center,
) { if (isOn) SignIcon(Sign.CHECK, null, 16.dp, Color.White) }

/** A question of an agent, with what it takes as an answer. What was chosen is sent with the words that stood there. */
@Composable
fun QuestionCard(question: Question, inside: Inside, presses: ChatPresses, modifier: Modifier = Modifier) = Card(modifier.padding(bottom = 12.dp), waits = true) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        val agent = inside.agents[question.agentId]
        Face(agent, 30.dp)
        Column(Modifier.weight(1f)) {
            Text(textOf(question.question, 1_200), style = Type.card)
            Quiet("${nameOf(agent)} asks")
        }
    }
    val isSending = question.id in inside.answering
    val answer: (List<String>) -> Unit = { if (!isSending) presses.answer(question, it) }
    Column(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
        when {
            isSending -> Quiet("Sending your answer…")
            question.options.isEmpty() -> Written(presses.reply(question.id), answer)
            question.many -> Several(question, answer)
            else -> for (option in question.options) Button(textOf(option, 300), { answer(listOf(option)) }, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun Several(question: Question, answer: (List<String>) -> Unit) {
    var chosen by rememberSaveable(question.id) { mutableStateOf(emptyList<Int>()) }
    question.options.forEachIndexed { n, option ->
        Row(
            Modifier.fillMaxWidth().toggleable(n in chosen, role = Role.Checkbox) { chosen = if (it) (chosen + n).sorted() else chosen - n }.heightIn(min = 48.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Tick(n in chosen)
            Text(textOf(option, 300), Modifier.weight(1f), style = Type.body)
        }
    }
    if (chosen.isNotEmpty()) Button("Send ${things(chosen.size, "answer", "answers")}", { answer(chosen.map(question.options::get)) }, Modifier.fillMaxWidth(), ButtonLook.YOU)
}

@Composable
private fun Written(text: TextFieldState, answer: (List<String>) -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    BasicTextField(
        text, Modifier.fillMaxWidth().semantics { contentDescription = "Your answer" }, textStyle = Type.input.copy(color = colors.ink), cursorBrush = SolidColor(colors.violet),
        lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = 5),
        decorator = { field ->
            Box(Modifier.background(colors.ground, shape).border(1.dp, colors.line, shape).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 13.dp)) {
                if (text.text.isEmpty()) Text("Your answer", Unspoken, color = colors.muted, style = Type.input)
                field()
            }
        },
    )
    if (text.text.isNotBlank()) Button("Send", { answer(listOf(text.text.toString().trim())) }, Modifier.fillMaxWidth(), ButtonLook.YOU)
}
