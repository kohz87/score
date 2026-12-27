package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.score.companion.voice.Dictation

// Where the person writes and chooses.

/** `.fd`. `says`: what it is for, also for TalkBack; `hint` stands in it while it is empty. */
@Composable
fun Field(text: TextFieldState, says: String, modifier: Modifier = Modifier, hint: String = says, least: Int = 1, most: Int = 5) {
    val shape = RoundedCornerShape(16.dp)
    BasicTextField(
        text, modifier.typedIn().semantics { contentDescription = says }, textStyle = Type.input.copy(color = colors.ink), cursorBrush = SolidColor(colors.violet),
        lineLimits = if (most == 1) TextFieldLineLimits.SingleLine else TextFieldLineLimits.MultiLine(least, most),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        decorator = { field ->
            Box(Modifier.background(colors.card, shape).border(1.dp, colors.line, shape).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 13.dp)) {
                if (text.text.isEmpty()) Text(hint, Unspoken, color = colors.muted, style = Type.input, maxLines = if (most == 1) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
                field()
            }
        },
    )
}

/** The same with the phone's own speech recognition beside it. `dictation` null: this phone can't. */
@Composable
fun SpokenField(text: TextFieldState, says: String, dictation: Dictation?, hint: String = says, least: Int = 1, most: Int = 6) =
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.Bottom) {
        Field(text, says, Modifier.weight(1f), hint, least, most)
        if (dictation != null) dictation.isOnFor(text).let { isOn ->
            SignButton(
                Sign.MIC, if (isOn) "Stop listening" else "Speak: $says", { dictation.press(text) },
                ground = if (isOn) colors.violetGround else colors.raised, ink = if (isOn) colors.violetInk else colors.ink,
            )
        }
    }

/** What the phone says about listening. */
@Composable
fun Heard(dictation: Dictation?) {
    val words = dictation?.says ?: return
    Column(Modifier.padding(horizontal = 4.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
        Quiet(words, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (dictation.canLoad) Button("Load it", dictation::load)
    }
}

/** `.op`: one of several, each as wide as its words. */
@Composable
fun Choices(content: @Composable () -> Unit) = FlowRow(Modifier.fillMaxWidth().selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) { content() }

@Composable
fun Choice(words: String, isOn: Boolean, onClick: () -> Unit, before: (@Composable () -> Unit)? = null) {
    val shape = RoundedCornerShape(24.dp)
    Row(
        Modifier.clip(shape).background(if (isOn) colors.violetGround else Color.Transparent).border(1.dp, if (isOn) colors.violet else colors.line, shape)
            .selectable(isOn, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp).padding(start = if (before == null) 16.dp else 10.dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        before?.invoke()
        Text(words, color = if (isOn) colors.violetInk else colors.ink, style = Type.body)
    }
}

/** A button that is only words: a small step beside what matters. */
@Composable
fun Small(words: String, onClick: () -> Unit, modifier: Modifier = Modifier) = Box(
    modifier.clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 4.dp, vertical = 8.dp), Alignment.CenterStart,
) { Text(words, color = colors.violetInk, style = Type.strong) }

/** Words over a field or a choice. */
@Composable
fun Label(words: String, top: Dp = 18.dp) = Text(words, Modifier.padding(start = 4.dp, top = top, bottom = 8.dp), color = colors.muted, style = Type.muted)
