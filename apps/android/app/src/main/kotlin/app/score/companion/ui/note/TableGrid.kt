package app.score.companion.ui.note

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import app.score.companion.core.note.Spot
import app.score.companion.core.note.Table
import app.score.companion.model.OpenNote
import app.score.companion.ui.Type
import app.score.companion.ui.colors
import app.score.companion.ui.typedIn
import kotlinx.coroutines.flow.drop

/**
 * A regular table: one field for each cell, and each row by itself in the list, so that of a long one only what is seen is drawn. Wider than the page, all rows
 * slide sideways together. `wide`: the page without its edges.
 */
internal fun LazyListScope.tableGrid(note: OpenNote, id: Long, table: Table, canWrite: Boolean, wide: Dp, slides: ScrollState) {
    items(table.height, { note.rowKey(id, it) }) { row -> TableRow(note, id, table, row, note.shiftOf(id).second, canWrite, wide, slides) }
}

internal fun OpenNote.rowKey(id: Long, row: Int) = "$id ${row - shiftOf(id).first}"

@Composable
private fun TableRow(note: OpenNote, id: Long, table: Table, row: Int, right: Int, canWrite: Boolean, page: Dp, slides: ScrollState) {
    val isFirst = row == 0
    val isLast = row == table.height - 1
    val line = colors.line
    val wide = max(100.dp * LocalDensity.current.fontScale, page / table.columns)
    fun round(isEdge: Boolean) = if (isEdge) 12.dp else 0.dp
    Row(
        Modifier.fillMaxWidth().padding(top = if (isFirst) 10.dp else 0.dp, bottom = if (isLast) 10.dp else 0.dp).clip(RoundedCornerShape(round(isFirst), round(isFirst), round(isLast), round(isLast)))
            .drawWithContent { drawContent(); frame(line, isFirst, isLast) }.background(if (isFirst) colors.raised else colors.card).horizontalScroll(slides).height(IntrinsicSize.Min),
    ) {
        repeat(table.columns) { column ->
            if (column > 0) Box(Modifier.fillMaxHeight().width(1.dp).background(line))
            key(column - right) { CellField(note, id, row, column, table, canWrite, Modifier.width(wide - 1.dp)) }
        }
    }
}

/** One part of the frame around what several items of the list draw. `hasLines`: with a line above each but the first. */
internal fun DrawScope.frame(color: Color, isFirst: Boolean, isLast: Boolean, hasLines: Boolean = true) {
    val thin = 1.dp.toPx()
    val round = 12.dp.toPx()
    val top = if (isFirst) thin / 2 else -2 * round
    val bottom = if (isLast) size.height - thin / 2 else size.height + 2 * round
    if (hasLines && !isFirst) drawRect(color, size = Size(size.width, thin))
    clipRect { drawRoundRect(color, Offset(thin / 2, top), Size(size.width - thin, bottom - top), CornerRadius(round), Stroke(thin)) }
}

@Composable
private fun CellField(note: OpenNote, id: Long, row: Int, column: Int, table: Table, canWrite: Boolean, modifier: Modifier) {
    val words = table.words(row, column)
    val state = remember { TextFieldState(words) }
    val requester = remember { FocusRequester() }
    val place by rememberUpdatedState(row to column)
    // The words that it begins with are the note's own.
    LaunchedEffect(Unit) { snapshotFlow { state.text.toString() }.drop(1).collect { if (note.cellField === state) note.hear(id) else note.write(id, place.first, place.second, it) } }
    // From elsewhere, or undone. The one that is written in was told already.
    LaunchedEffect(words) { if (note.cellField !== state && state.text.toString().replace('\n', ' ').trim() != words) state.setTextAndPlaceCursorAtEnd(words) }
    LaunchedEffect(note.go, row, column) {
        val go = note.go?.takeIf { it.id == id && it.row == row && it.column == column } ?: return@LaunchedEffect
        state.edit { selection = TextRange(go.at.coerceAtMost(length)) }
        requester.requestFocus()
        note.go = null
    }
    BasicTextField(
        state,
        modifier.typedIn().focusRequester(requester).onFocusChanged {
            if (it.isFocused) { if (canWrite) note.enter(id, state, row, column) else note.chosen = null } else if (note.cellField === state) note.leave(id)
        }.semantics { contentDescription = "Row ${row + 1}, column ${column + 1}" },
        // Enter goes a row down; a pasted line's end becomes a blank.
        inputTransformation = remember(row, column, table.height) {
            InputTransformation {
                val now = asCharSequence().toString()
                if ('\n' !in now && '\r' !in now) return@InputTransformation
                val isEnter = now.length == originalText.length + 1
                for (i in now.indices.reversed()) if (now[i] == '\n' || now[i] == '\r') replace(i, i + 1, if (isEnter) "" else " ")
                if (isEnter && row + 1 < table.height) note.go = Spot(id, Spot.END, row + 1, column)
            }
        },
        readOnly = !canWrite,
        textStyle = Type.body.copy(color = if (row == 0) colors.ink else colors.soft, fontWeight = if (row == 0) FontWeight.SemiBold else FontWeight.Normal),
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        cursorBrush = SolidColor(colors.violet),
        decorator = { field -> Box(Modifier.padding(horizontal = 11.dp, vertical = 12.dp)) { field() } },
    )
}