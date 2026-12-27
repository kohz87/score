package app.score.companion.ui.note

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Remembered
import app.score.companion.model.troubleOf
import app.score.companion.ui.Button
import app.score.companion.ui.ButtonLook
import app.score.companion.ui.Card
import app.score.companion.ui.ConnectionStrip
import app.score.companion.ui.Empty
import app.score.companion.ui.Field
import app.score.companion.ui.Nav
import app.score.companion.ui.PageBar
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Type
import app.score.companion.ui.colors
import app.score.companion.ui.things

/** What one agent remembers, each with where it is from. */
@Composable
fun MemoryPage(agentId: String, inside: Inside, presses: Presses, nav: Nav) {
    val own = presses.notes.remembered
    val memory = own.of(agentId)
    val name = lineOf(inside.agents[agentId]?.name ?: "this agent", 60)
    val facts = own.linesOf(agentId).filterNot(own::isGone)
    PageBar("What $name remembers", nav::back, under = if (memory == null || memory.isAway) null else things(facts.size, "memory", "memories"))
    var opened by remember(agentId) { mutableStateOf<Remembered.Key?>(null) }
    LazyColumn(
        Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
        contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 26.dp),
    ) {
        item("strip") {
            Column {
                if (inside.connection !is Connection.Here) ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
                val trouble = own.troubleOf(agentId)
                if (trouble != null) Failed(trouble) { own.read(agentId) }
                else if (memory == null) Empty("Asking Score…")
                else if (memory.isAway) Empty("What $name remembers can’t be read now. The program that keeps it isn’t running.")
                else if (facts.isEmpty()) Empty("Nothing yet. What $name learns from you stands here.")
                if (memory?.kept == "outside" && !memory.isAway) Quiet("$name keeps this by itself. It is only read here, and changed on the web.", Modifier.padding(start = 4.dp, end = 4.dp, bottom = 12.dp))
                if (memory?.kept == "program") Quiet("Its coding program keeps more for itself, and that isn’t shown here.", Modifier.padding(start = 4.dp, end = 4.dp, bottom = 12.dp))
            }
        }
        itemsIndexed(facts, { _, it -> it.key.run { "$path $line $n" } }) { n, line ->
            FactCard(agentId, line, name, own, memory!!.canChange, if (opened == null) n == 0 else opened == line.key) { opened = line.key }
        }
        if (memory?.canChange == true && facts.isNotEmpty()) item("final") {
            Quiet(
                "What is forgotten is gone for good after eight seconds, also from the note’s older versions in Score." + when (memory.git) { "no" -> ""; "yes" -> " A copy stays in your own Git history."; else -> " If you keep Knowledge in a Git of your own, an older copy may stay there." },
                Modifier.padding(horizontal = 4.dp, vertical = 8.dp),
            )
        }
    }
}

@Composable
private fun FactCard(agentId: String, line: Remembered.Line, name: String, own: Remembered, canChange: Boolean, isOpen: Boolean, onOpen: () -> Unit) {
    val fact = line.fact
    if (own.isGoing(line)) return Card(Modifier.padding(bottom = 12.dp).semantics { liveRegion = LiveRegionMode.Polite }, padding = PaddingValues(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Forgotten", Modifier.weight(1f), style = Type.body)
            Tag("Undo") { own.undo(line) }
        }
    }
    val words = own.corrections[line.key]
    Card(Modifier.padding(bottom = 12.dp), onClick = if (isOpen || !canChange) null else onOpen) {
        if (words != null) {
            Text("Correct it", Modifier.padding(bottom = 6.dp), color = colors.muted, style = Type.muted)
            Field(words, "Correct it", Modifier.fillMaxWidth(), hint = "", least = 3, most = 10)
            Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
                Button("Cancel", { own.corrections -= line.key }, Modifier.weight(1f))
                Button(if (own.sending == line.key) "Saving…" else "Save", { own.correct(agentId, line, words.text.toString(), name) }, Modifier.weight(1f), ButtonLook.INK, isOn = own.sending == null)
            }
            return@Card
        }
        Text(textOf(fact.text, 4_000), style = Type.input)
        Quiet(lineOf(fact.from.words, 200), Modifier.padding(top = 8.dp))
        if (own.hasStayed(line)) Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
            Text("Score couldn’t forget this. It is still remembered.", Modifier.padding(top = 10.dp), color = colors.bad, style = Type.body)
            Button("Try again", { own.forget(agentId, line) }, Modifier.fillMaxWidth().padding(top = 10.dp))
        } else if (isOpen && canChange) Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
            Button("Correct", { own.corrections[line.key] = TextFieldState(fact.text) }, Modifier.weight(1f))
            Button("Forget", { own.forget(agentId, line) }, Modifier.weight(1f), ink = colors.bad)
        }
    }
}
