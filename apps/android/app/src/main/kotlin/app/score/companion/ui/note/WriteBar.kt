package app.score.companion.ui.note

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.score.companion.core.note.Kind
import app.score.companion.core.note.LineKind
import app.score.companion.core.note.Look
import app.score.companion.core.note.Press
import app.score.companion.core.note.lineAt
import app.score.companion.core.note.marksOf
import app.score.companion.model.OpenNote
import app.score.companion.model.looks
import app.score.companion.ui.Button
import app.score.companion.ui.Quiet
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Type
import app.score.companion.ui.colors
import kotlin.math.roundToInt

private const val TOOL = "tool"

/** `.tb`: over the keyboard, and it slides sideways. In a table it has the rows and the columns. */
@Composable
fun WriteBar(note: OpenNote, onLink: () -> Unit, onPhoto: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    BoxWithConstraints(Modifier.padding(start = 10.dp, end = 10.dp, bottom = 6.dp).fillMaxWidth().clip(shape).background(colors.card).border(1.dp, colors.line, shape)) {
        Sliding(maxWidth, Modifier.semantics { paneTitle = "Write" }) { Tools(note, onLink, onPhoto) }
    }
}

/** What the line with the caret has. */
private fun OpenNote.lineNow() = writing?.takeIf { kindOf(it) == Kind.STRETCH }?.let { field(it) }?.run { lineAt(text, selection.max.coerceAtMost(text.length)) }

private fun OpenNote.looksNow(): Set<Look> = lineNow()?.let { line ->
    val field = field(writing!!)
    val at = field.selection.max - line.from
    marksOf(field.text.substring(line.from, line.to)).styled.filter { at in it.from..it.to }.mapTo(HashSet()) { it.look }
}.orEmpty()

@Composable
private fun Tools(note: OpenNote, onLink: () -> Unit, onPhoto: () -> Unit) {
    Tool(Sign.UNDO, "Undo", note.canUndo, onClick = note::undo)
    if (note.cell != null) {
        Quiet("Row", Modifier.padding(start = 4.dp))
        Tool(Sign.MINUS, "Remove this row", onClick = note::removeRow)
        Tool(Sign.PLUS, "Add a row", onClick = note::addRow)
        Quiet("Column", Modifier.padding(start = 4.dp))
        Tool(Sign.MINUS, "Remove this column", onClick = note::removeColumn)
        Tool(Sign.PLUS, "Add a column", onClick = note::addColumn)
        return Tool(Sign.BIN, "Delete the table", onClick = note::removeTable)
    }
    if (note.writing != null && note.kindOf(note.writing) != Kind.STRETCH) return
    val line = note.lineNow()
    val looks = note.looksNow()
    Tool(Sign.LINK, "Link a note", onClick = onLink)
    Tool(Sign.BOX, "Checkbox", isNow = line?.kind == LineKind.BOX) { note.press(Press.BOX) }
    // Not the last one as in the mock-up: there nobody saw it without sliding.
    Tool(Sign.PHOTO, "Photo", onClick = onPhoto)
    Tool(Sign.HEADING, "Heading", isNow = line?.kind == LineKind.HEADING) { note.press(Press.HEADING) }
    Tool(Sign.LIST, "List", isNow = line?.kind == LineKind.BULLET) { note.press(Press.LIST) }
    Tool(Sign.TABLE, "Table", onClick = note::newTable)
    Tool(Sign.BOLD, "Bold", isNow = Look.BOLD in looks) { note.press(Press.BOLD) }
    Tool(Sign.ITALIC, "Italic", isNow = Look.ITALIC in looks) { note.press(Press.ITALIC) }
    Tool(Sign.HASH, "Tag") { note.press(Press.TAG) }
}

/** What is wider than the bar slides, and shows it: the space between the tools is so that the bar's edge cuts one of them in half. */
@Composable
private fun Sliding(seen: Dp, modifier: Modifier, tools: @Composable () -> Unit) = Layout(tools, modifier.horizontalScroll(rememberScrollState())) { all, _ ->
    val placed = all.map { it.measure(Constraints()) }
    val edge = 6.dp.roundToPx()
    val high = maxOf(48.dp.roundToPx(), placed.maxOf { it.height })
    var gap = 2.dp.toPx()
    fun left(n: Int) = edge + placed.take(n).sumOf { it.width } + gap * n
    val view = seen.roundToPx()
    if (left(placed.size) - gap + edge > view) {
        fun middle(n: Int) = left(n) + placed[n].width / 2f
        val cut = placed.indices.lastOrNull { it > 0 && all[it].layoutId == TOOL && middle(it) <= view }
        if (cut != null) gap += (view - middle(cut)) / cut
    }
    layout((left(placed.size) - gap + edge).roundToInt(), high + 4.dp.roundToPx()) {
        placed.forEachIndexed { n, it -> it.placeRelative(left(n).roundToInt(), (high + 4.dp.roundToPx() - it.height) / 2) }
    }
}

/** Takes no focus, so the keyboard stays. */
@Composable
private fun Tool(sign: Sign, says: String, isOn: Boolean = true, isNow: Boolean = false, onClick: () -> Unit) = Box(
    Modifier.layoutId(TOOL).size(48.dp).clip(RoundedCornerShape(12.dp)).background(if (isNow) colors.violetGround else Color.Transparent).focusProperties { canFocus = false }
        .clickable(isOn, role = Role.Button, onClick = onClick).semantics { contentDescription = says; if (isNow) selected = true }.alpha(if (isOn) 1f else .4f),
    Alignment.Center,
) { SignIcon(sign, null, 24.dp, if (isNow) colors.violetInk else colors.ink) }

/** `.kb`: what a note leads to. It goes while the page is moved down, and comes back on the way up. */
@Composable
fun NoteBar(hasWords: Boolean, isShown: Boolean, modifier: Modifier, onSheet: (SheetKind) -> Unit, onNew: () -> Unit) {
    val away by animateFloatAsState(if (isShown) 0f else 1f, tween(220), label = "bar")
    if (away == 1f) return
    val shape = RoundedCornerShape(26.dp)
    Row(modifier.graphicsLayer { translationY = away * 90.dp.toPx(); alpha = 1 - away }.fillMaxWidth().shadow(8.dp, shape).clip(shape).background(colors.card).border(1.dp, colors.line, shape).padding(if (hasWords) 6.dp else 0.dp)) {
        @Composable
        fun one(sign: Sign, words: String, onClick: () -> Unit) = Column(
            Modifier.weight(1f).clip(RoundedCornerShape(20.dp)).clickable(isShown, role = Role.Button, onClick = onClick).heightIn(min = if (hasWords) 50.dp else 48.dp).then(if (hasWords) Modifier.padding(vertical = 4.dp) else Modifier.semantics { contentDescription = words }),
            Arrangement.spacedBy(2.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
        ) {
            SignIcon(sign, null, 24.dp)
            if (hasWords) Text(words, style = Type.under, maxLines = 1)
        }
        one(Sign.FOLDER, "Files") { onSheet(SheetKind.NOTE_FILES) }
        one(Sign.SEARCH, "Find") { onSheet(SheetKind.NOTE_FIND) }
        one(Sign.PLUS, "New", onNew)
        one(Sign.DOTS, "More") { onSheet(SheetKind.NOTE_MORE) }
    }
}
