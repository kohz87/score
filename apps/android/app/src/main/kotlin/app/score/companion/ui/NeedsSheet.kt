package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.Need
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.Question
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside

/** What waits. A question is answered here; approvals come with part A3, so their cards say where to answer until then. */
@Composable
fun NeedsSheet(inside: Inside, presses: Presses, onChat: (ChatKey) -> Unit, onClose: () -> Unit) = Sheet(if (inside.waiting.isEmpty()) "Nothing needs you" else "Needs you", onClose) {
    for (item in inside.waiting) {
        if (item is Question) {
            QuestionCard(item, inside, presses)
            continue
        }
        val list = (item as? Approval)?.list
        // One sentence for TalkBack; of a list each call is one.
        Card(Modifier.padding(bottom = 12.dp).then(if (list == null) Modifier.semantics(mergeDescendants = true) { } else Modifier), waits = true) {
            val (agentId, title, under) = when (item) {
                is Approval -> Triple(item.agentId, lineOf(item.title), textOf((listOf(item.command) + item.lines).filter(String::isNotBlank).joinToString("\n"), 600))
                is OtherWaiting -> Triple(null, lineOf(item.text), item.task?.let { listOfNotNull(lineOf(it.title), it.said).joinToString("\n") }?.let { textOf(it, 600) })
                else -> Triple(null, "Something new waits", null)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                val agent = inside.agents[agentId]
                if (agent != null) Face(agent, 30.dp)
                Text(title, Modifier.weight(1f), style = Type.card)
            }
            if (!under.isNullOrEmpty()) Text(under, Modifier.padding(top = 6.dp), color = colors.soft, style = Type.muted)
            if (list != null) ListedCalls(list)
            (item as? OtherWaiting)?.task?.need?.let { Choices(it) }
            Quiet("Answer it in Score on the web.", Modifier.padding(top = 10.dp))
            val chatId = item.chatId
            if (chatId != null) Button("Open the chat", { onChat(ChatKey(chatId)) }, Modifier.padding(top = 12.dp))
        }
    }
}

/** What its agent offers as an answer, and what the person can do: the labels of the web's buttons. They are pressed there until part A4. */
@Composable
private fun Choices(need: Need) {
    val (answers, ways) = listOf(need.choices, need.buttons.map { it.label }).map { all -> all.joinToString(" · ") { lineOf(it, 200) } }
    if (answers.isNotEmpty()) Text("It offers: $answers", Modifier.padding(top = 6.dp), style = Type.muted)
    if (ways.isNotEmpty()) Text("You can choose: $ways", Modifier.padding(top = 6.dp), style = Type.muted)
}

/** Every call of the card. What it is about, and what a server asks, are words of others: each stands in a place of its own. */
@Composable
private fun ListedCalls(list: Calls) = Column(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp)) {
    val server = lineOf(list.server, 60)
    if (list.isAskedByServer) Quiet("$server asks this itself. The words are its own.")
    for (call in list.calls) Column(
        Modifier.fillMaxWidth().background(colors.raised, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp).semantics(mergeDescendants = true) { },
        Arrangement.spacedBy(2.dp),
    ) {
        for (name in call.names) {
            Text(lineOf(name.what, 300), style = Type.strong)
            name.who?.let { Text(lineOf(it, 300), color = colors.soft, style = Type.muted) }
            name.day?.let { Quiet(lineOf(it, 60)) }
        }
        for (one in call.args) Text("${lineOf(one.name, 60)}: ${lineOf(one.value, 300)}", color = colors.soft, style = Type.muted)
        // Without either, the call itself is all there is to see.
        if (call.names.isEmpty() && call.args.isEmpty()) Text(textOf(call.shown, 600), color = colors.soft, style = Type.under.copy(fontFamily = FontFamily.Monospace))
        call.said?.let { said ->
            Quiet("$server asks:", Modifier.padding(top = 6.dp))
            Text(textOf(said), style = Type.body)
        }
        if (!call.open) Quiet("No longer waits")
    }
}
