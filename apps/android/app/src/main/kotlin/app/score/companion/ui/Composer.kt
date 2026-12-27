package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.lineOf
import app.score.companion.core.talk.Enclosed
import app.score.companion.model.ChatKey
import app.score.companion.model.LONGEST_MESSAGE
import app.score.companion.voice.Dictation
import app.score.companion.voice.rememberDictation

/** The word behind an @ that is being written at the cursor: where it begins, and how far it is. Null: none. */
fun mentionAt(text: CharSequence, cursor: Int): Pair<Int, String>? {
    var from = minOf(cursor, text.length)
    while (from > 0 && (text[from - 1].isLetterOrDigit() || text[from - 1] in "-_")) from--
    if (from == 0 || text[from - 1] != '@' || (from > 1 && !text[from - 2].isWhitespace())) return null
    return from - 1 to text.substring(from, minOf(cursor, text.length))
}

/** Whose id or name begins like this. */
fun mentioned(members: List<Agent>, written: String): List<Agent> =
    members.filter { it.id.startsWith(written, ignoreCase = true) || it.name.startsWith(written, ignoreCase = true) }

/** Score goes by the id. */
fun TextFieldState.mention(agent: Agent) {
    val (from, _) = mentionAt(text, selection.end) ?: return
    edit {
        val to = selection.end
        val word = "@${agent.id} "
        replace(from, to, word)
        selection = TextRange(from + word.length)
    }
}

/** `.cp`: the box to write in. `members`: who can be named with an @; empty where that means nothing. */
@Composable
fun Composer(key: ChatKey, hint: String, presses: ChatPresses, nav: Nav, isHome: Boolean, members: List<Agent> = emptyList(), onSent: () -> Unit = {}) {
    val draft = presses.draft(key)
    val dictation = rememberDictation()
    // The words are looked at only as long as there is somebody to name.
    val names = if (members.isEmpty()) emptyList() else mentionAt(draft.text.text, draft.text.selection.end)?.let { mentioned(members, it.second) }.orEmpty()
    val isEmpty = draft.text.text.isBlank() && draft.files.isEmpty()
    val send = {
        dictation?.stop()
        presses.send(key, isHome)
        onSent()
    }
    Column(Modifier.fillMaxWidth()) {
        if (names.isNotEmpty()) Members(names) { draft.text.mention(it) }
        if (draft.files.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
            for (file in draft.files) Added(file) { presses.remove(key, file) }
        }
        Under(draft.text, dictation)
        val shape = RoundedCornerShape(28.dp)
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 6.dp).clip(shape).background(colors.card).border(1.dp, colors.line, shape)
                .padding(start = 4.dp, top = 4.dp, end = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            SignButton(Sign.PLUS, "Add a picture or a file", { nav.over(SheetKind.ADD) })
            BasicTextField(
                draft.text, Modifier.weight(1f).typedIn().heightIn(min = 48.dp).padding(horizontal = 6.dp).semantics { contentDescription = hint },
                textStyle = Type.input.copy(color = colors.ink), cursorBrush = SolidColor(colors.violet),
                lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = 6),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                decorator = { field ->
                    Box(Modifier.heightIn(min = 48.dp).padding(vertical = 8.dp), Alignment.CenterStart) {
                        if (draft.text.text.isEmpty()) Text(hint, Unspoken, color = colors.muted, style = Type.input, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        field()
                    }
                },
            )
            if (dictation != null) SignButton(
                Sign.MIC, if (dictation.isOn) "Stop listening" else "Speak instead of typing", { dictation.press(draft.text) },
                ground = if (dictation.isOn) colors.violetGround else colors.card, ink = if (dictation.isOn) colors.violetInk else colors.ink,
            )
            SignButton(
                Sign.SEND, "Send", send, if (isEmpty) Modifier.semantics { disabled() } else Modifier,
                ground = if (isEmpty) colors.raised else colors.ink, ink = if (isEmpty) colors.muted else colors.ground, isOn = !isEmpty,
            )
        }
    }
}

/** What is worth a line right above the box. */
@Composable
private fun Under(text: TextFieldState, dictation: Dictation?) {
    val words = when {
        // A sign takes up to three bytes, so shorter ones needn't be counted at each letter.
        text.text.length > LONGEST_MESSAGE / 3 && text.text.toString().encodeToByteArray().size > LONGEST_MESSAGE -> "Too long for one message"
        else -> dictation?.says
    } ?: return
    Column(Modifier.padding(start = 24.dp, end = 24.dp, bottom = 6.dp), Arrangement.spacedBy(8.dp)) {
        Quiet(words, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (dictation?.canLoad == true) Button("Load it", dictation::load)
    }
}

@Composable
private fun Members(all: List<Agent>, onPick: (Agent) -> Unit) = Column(
    Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 8.dp).clip(RoundedCornerShape(20.dp)).background(colors.card)
        .border(1.dp, colors.line, RoundedCornerShape(20.dp)).heightIn(max = 236.dp).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp),
) {
    all.forEachIndexed { n, agent ->
        ListRow(n == all.lastIndex, Modifier.clickable(role = Role.Button) { onPick(agent) }) {
            Face(agent, 30.dp)
            TwoLines(nameOf(agent), lineOf(agent.role), oneLine = true)
        }
    }
}

@Composable
private fun Added(file: Enclosed, onRemove: () -> Unit) = Row(
    Modifier.clip(RoundedCornerShape(16.dp)).background(colors.card).border(1.dp, colors.line, RoundedCornerShape(16.dp)).padding(start = 12.dp),
    Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
) {
    SignIcon(if (file.isPicture) Sign.PHOTO else Sign.FILE, null)
    Column(Modifier.widthIn(max = 150.dp)) {
        Text(lineOf(file.name), style = Type.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(sizeOf(file.size), color = colors.muted, style = Type.under)
    }
    SignButton(Sign.CLOSE, "Take ${lineOf(file.name, 80)} out", onRemove)
}
