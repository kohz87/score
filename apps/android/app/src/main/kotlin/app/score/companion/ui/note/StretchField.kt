package app.score.companion.ui.note

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.AndroidClipboard
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.score.companion.core.note.Hidden
import app.score.companion.core.note.Line
import app.score.companion.core.note.LineKind
import app.score.companion.core.note.Look
import app.score.companion.core.note.Marks
import app.score.companion.core.note.NO_WIDTH
import app.score.companion.core.note.Spot
import app.score.companion.core.note.Styled
import app.score.companion.core.note.Without
import app.score.companion.core.note.afterEnter
import app.score.companion.core.note.changeBetween
import app.score.companion.core.note.lineAt
import app.score.companion.core.note.marksOf
import app.score.companion.model.OpenNote
import app.score.companion.ui.ScoreColors
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Type
import app.score.companion.ui.Unspoken
import app.score.companion.ui.colors
import app.score.companion.ui.typedIn

private val DEEPER = 18.dp
private val INDENT = 34.dp

/** What one stretch looks like now, for the boxes and the dots. The painting asks with its own text: it runs once more before the state says the new letter. */
class Painted(val state: TextFieldState, private val isPlain: Boolean) {
    var isWriting by mutableStateOf(false)
    /** Android's own layout of what is shown. */
    var layout: () -> TextLayoutResult? = { null }

    private var last = "" to marksOf("")
    fun marksFor(text: String): Marks = if (isPlain) NONE else last.let { (known, marks) -> if (known == text) marks else marksOf(text).also { last = text to it } }

    val marks: Marks by derivedStateOf { marksFor(state.text.toString()) }
    val hidden: List<Hidden> by derivedStateOf { if (isWriting) state.selection.let { marks.hiddenNow(it.min, it.max) } else marks.hiddenNow() }
    val without by derivedStateOf { Without(hidden) }
    /** Lines that TalkBack hears of by themselves. */
    val named: List<Named> by derivedStateOf { marks.lines.filter(::isNamed).map { Named(it.kind, it.isDone, state.text.substring(it.words, it.to)) } }

    fun isNamed(line: Line) = line.kind == LineKind.BOX || line.kind == LineKind.HEADING
    fun row(line: Line, laid: TextLayoutResult): Int = laid.getLineForOffset(without.inShown(line.words).coerceAtMost(laid.layoutInput.text.length))
    /** Arabic and Hebrew begin at the right, and so does what is drawn before their words. */
    fun isFromRight(line: Line, laid: TextLayoutResult) = laid.getParagraphDirection(without.inShown(line.words).coerceAtMost(laid.layoutInput.text.length)) == ResolvedTextDirection.Rtl
    /** The place in the text under a finger. At the end of a paragraph of the layout Android would say the start of the next. */
    fun placeAt(place: Offset): Int? = layout()?.let { laid ->
        val at = laid.getOffsetForPosition(place)
        val isNext = at > 0 && laid.layoutInput.text[at - 1] == NO_WIDTH && laid.getLineForVerticalPosition(place.y) < laid.getLineForOffset(at)
        val there = without.inText(if (isNext) at - 1 else at)
        lineAt(state.text, there).let { if (it.isWhole) maxOf(there, it.words) else there }
    }

    fun linkAt(place: Offset): Styled? = layout()?.let { laid ->
        val at = laid.getOffsetForPosition(place)
        marks.styled.find { it.look == Look.LINK && at in without.inShown(it.from)..<without.inShown(it.to) }?.takeIf { laid.getBoundingBox(at).run { place.y in top..bottom } }
    }
}

private val NONE = Marks(emptyList(), emptyList(), emptyList())

data class Named(val kind: LineKind, val isDone: Boolean, val words: String)

private class Paint(private val of: Painted, private val colors: ScoreColors, private val density: Density) : OutputTransformation {
    override fun TextFieldBuffer.transformOutput() {
        val marks = of.marksFor(originalText.toString())
        val hidden = if (of.isWriting) marks.hiddenNow(originalSelection.min, originalSelection.max) else marks.hiddenNow()
        val without = Without(hidden)
        for (h in hidden.asReversed()) replace(h.from, h.to, h.shown)
        fun style(from: Int, to: Int, style: SpanStyle) { if (to > from) addStyle(style, without.inShown(from), without.inShown(to)) }
        for (line in marks.lines) {
            when (line.kind) {
                LineKind.HEADING -> style(line.from, line.to, SpanStyle(colors.ink, if (line.level == 1) 21.sp else 18.sp, FontWeight.SemiBold))
                LineKind.BOX -> if (line.isDone) style(line.words, line.to, SpanStyle(colors.muted, textDecoration = TextDecoration.LineThrough))
                LineKind.QUOTE -> style(line.words, line.to, SpanStyle(colors.muted))
                else -> Unit
            }
        }
        indent(marks.lines, without, density)
        for (s in marks.styled) style(s.from, s.to, when (s.look) {
            Look.BOLD -> SpanStyle(colors.ink, fontWeight = FontWeight.Bold)
            Look.ITALIC -> SpanStyle(fontStyle = FontStyle.Italic)
            Look.STRIKE -> SpanStyle(textDecoration = TextDecoration.LineThrough)
            Look.CODE -> SpanStyle(fontFamily = FontFamily.Monospace, background = colors.raised)
            Look.LINK -> SpanStyle(colors.violetInk, textDecoration = TextDecoration.Underline)
        })
        if (of.isWriting) for (h in marks.openMarks(originalSelection.min, originalSelection.max)) style(h.from, h.to, SpanStyle(colors.muted, fontWeight = FontWeight.Normal))
    }
}

/**
 * Lines that begin equally far in are one paragraph of the layout. Between two such paragraphs the layout breaks the line by itself, and a line's end there would
 * give an empty line more: so it is shown as a sign without width. Blank lines go with what is above them; so mostly it is a blank line's end.
 */
private fun TextFieldBuffer.indent(lines: List<Line>, without: Without, density: Density) {
    fun far(line: Line) = when (line.kind) {
        LineKind.PLAIN, LineKind.HEADING -> 0.dp to 0.dp
        LineKind.NUMBER -> DEEPER * line.level + 8.dp to DEEPER * line.level + INDENT
        else -> (DEEPER * line.level + INDENT).let { it to it }
    }
    var first = 0
    while (first < lines.size) {
        val now = far(lines[first])
        var next = first + 1
        while (next < lines.size && (lines[next].from == lines[next].to || far(lines[next]) == now)) next++
        val from = without.inShown(lines[first].from)
        var to = without.inShown(lines[next - 1].to)
        if (next < lines.size) replace(to, ++to, NO_WIDTH.toString())
        with(density) { addStyle(ParagraphStyle(textIndent = TextIndent(now.first.toSp(), now.second.toSp())), from, to) }
        first = next
    }
}

/**
 * Copy and cut would take the text as it is shown, without its marks. What goes to the clipboard is what is written. An `AndroidClipboard`, for with any other one the
 * menu over selected words ends the app. `all`: the whole code that this is a part of; whoever selected all of the field meant that.
 */
private class Copied(private val phones: AndroidClipboard, private val state: TextFieldState, private val all: () -> String?) : AndroidClipboard by phones {
    var selected = ""

    override suspend fun setClipEntry(clipEntry: ClipEntry?) {
        // When a cut comes here, the words are gone already.
        val words = state.selection.let { if (it.collapsed) selected else if (it.length < state.text.length) state.text.substring(it.min, it.max) else all() ?: state.text.toString() }
        phones.setClipEntry(if (clipEntry == null || words.isEmpty()) clipEntry else ClipEntry(ClipData.newPlainText("", words)))
    }
}

/** Enter in lists, and no CR from what is pasted: in the same moment as the key, before the keyboard hears of it. */
private fun keys(clipboard: Copied) = InputTransformation {
    // Selected and cut within one frame: nobody else has seen what was selected.
    if (changes.changeCount > 0 && !originalSelection.collapsed) clipboard.selected = originalText.substring(originalSelection.min, originalSelection.max)
    while (true) replace(asCharSequence().indexOf('\r').takeIf { it >= 0 } ?: break, asCharSequence().indexOf('\r') + 1, "")
    if (changes.changeCount == 0 || hasSelection) return@InputTransformation
    val now = asCharSequence().toString()
    val more = afterEnter(originalText.toString(), now, selection.start) ?: return@InputTransformation
    changeBetween(now, more.text)?.let { replace(it.from, it.to, it.insert) }
    selection = TextRange(more.from, more.to)
}

/** Which part of long code this is, from 1. */
data class Plain(val part: Int, val of: Int) {
    val isMore: Boolean get() = part > 1
    val goesOn: Boolean get() = part < of
}

/**
 * One stretch as one field. `plain`: code, HTML and tables that aren't regular, as they are written. `onLink`: one was pressed. `onNewLink`: `[[` was typed.
 */
@Composable
fun StretchField(note: OpenNote, id: Long, plain: Plain?, canWrite: Boolean, onLink: (String) -> Unit, onNewLink: () -> Unit) {
    val isPlain = plain != null
    val state = remember(id) { note.field(id) }
    val painted = remember(id, isPlain) { Painted(state, isPlain) }
    val colors = colors
    val density = LocalDensity.current
    val requester = remember { FocusRequester() }
    val phones = LocalClipboard.current as AndroidClipboard
    val clipboard = remember(phones, state) { Copied(phones, state) { note.wholeOf(id) } }
    LaunchedEffect(id) {
        snapshotFlow { state.text }.collect { now ->
            val before = note.textOf(id).length
            note.hear(id)
            val at = state.selection
            if (!isPlain && painted.isWriting && now.length == before + 1 && at.collapsed && now.substring(0, at.start.coerceAtMost(now.length)).endsWith("[[")) onNewLink()
        }
    }
    if (!isPlain) LaunchedEffect(id) {
        // The caret never stands in or before a mark that is drawn: a letter there would break it.
        var last = 0
        snapshotFlow { state.selection }.collect { at ->
            if (at.collapsed) lineAt(state.text, at.start).let {
                // Coming from the words by an arrow key, it goes on to the line above.
                if (it.isWhole && at.start < it.words) state.edit { selection = TextRange(if (last == it.words && it.from > 0) it.from - 1 else it.words) }
            } else clipboard.selected = state.text.substring(at.min, at.max)
            last = state.selection.start
        }
    }
    LaunchedEffect(note.go, canWrite) {
        val go = note.go?.takeIf { it.id == id && canWrite && !it.isCell } ?: return@LaunchedEffect
        state.edit { selection = TextRange(go.at.coerceAtMost(length)) }
        requester.requestFocus()
        note.go = null
    }
    val named = painted.named
    Layout(
        {
            CompositionLocalProvider(LocalClipboard provides clipboard) { BasicTextField(
                state,
                Modifier.typedIn().focusRequester(requester).onFocusChanged {
                    if (it.isFocused) { if (canWrite) note.enter(id) else note.chosen = null } else if (painted.isWriting) note.leave(id)
                    painted.isWriting = it.isFocused && canWrite
                }.semantics { contentDescription = if (plain == null) "Text of the note" else if (plain.of == 1) "Written as it is" else "Written as it is, part ${plain.part} of ${plain.of}" },
                readOnly = !canWrite,
                inputTransformation = remember(clipboard) { keys(clipboard) },
                textStyle = if (isPlain) Type.body.copy(color = colors.soft, fontFamily = FontFamily.Monospace) else Type.note.copy(color = colors.soft),
                keyboardOptions = if (isPlain) KeyboardOptions(autoCorrectEnabled = false) else KeyboardOptions(KeyboardCapitalization.Sentences),
                onTextLayout = { painted.layout = it },
                cursorBrush = SolidColor(colors.violet),
                decorator = { field -> Box { if (note.laid.text.isEmpty()) Text("Text", Unspoken, color = colors.muted, style = Type.note); field() } },
                outputTransformation = remember(painted, colors, density) { if (isPlain) null else Paint(painted, colors, density) },
            ) }
            named.forEachIndexed { n, line ->
                val at = { painted.marks.lines.filter(painted::isNamed)[n].words }
                if (line.kind == LineKind.BOX) Tick(line, canWrite, painted.layout()?.let { laid -> painted.marks.lines.filter(painted::isNamed).getOrNull(n)?.let { painted.isFromRight(it, laid) } } == true) { note.tick(id, at()) }
                else Box(Modifier.semantics { heading(); contentDescription = line.words; onClick("Write here") { note.go = Spot(id, at()); true } })
            }
        },
        Modifier.fillMaxWidth().then(if (plain == null) Modifier else {
            val (above, below) = (if (plain.isMore) 0.dp else 12.dp) to if (plain.goesOn) 0.dp else 12.dp
            Modifier.padding(top = above * 2 / 3, bottom = below * 2 / 3).clip(RoundedCornerShape(above, above, below, below)).background(colors.card)
                .drawBehind { frame(colors.line, !plain.isMore, !plain.goesOn, hasLines = false) }.padding(start = 12.dp, top = above, end = 12.dp, bottom = below)
        })
            // Before the field gets the press.
            .pointerInput(painted) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    val up = waitForUpOrCancellation(PointerEventPass.Initial) ?: return@awaitEachGesture
                    if (isPlain || up.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis) return@awaitEachGesture
                    painted.linkAt(up.position)?.takeIf { !painted.isWriting }?.let { up.consume(); return@awaitEachGesture onLink(it.target.orEmpty()) }
                    // The field looks for the place when the line already shows its marks, which moves the words. The place under the finger is the one from before.
                    val aim = painted.placeAt(up.position) ?: return@awaitEachGesture
                    awaitPointerEvent(PointerEventPass.Final)
                    if (painted.isWriting && state.selection.collapsed) state.edit { selection = TextRange(aim.coerceAtMost(length)) }
                }
            }
            .drawBehind { dots(painted, colors) },
    ) { all, limits ->
        val field = all[0].measure(limits.copy(minWidth = limits.maxWidth))
        val laid = painted.layout()
        val lines = painted.marks.lines.filter(painted::isNamed)
        val boxes = if (laid == null) emptyList() else all.drop(1).zip(lines).map { (box, line) ->
            val row = painted.row(line, laid)
            val top = laid.getLineTop(row).toInt()
            val isBox = line.kind == LineKind.BOX
            // 48 dp wide, from the page's edge up to the words, and as high as its line.
            val high = laid.getLineBottom(row).toInt() - top
            val left = if (isBox) (DEEPER * line.level + INDENT - 48.dp).roundToPx() else 0
            val wide = if (isBox) 48.dp.roundToPx() else field.width
            Triple(box.measure(Constraints.fixed(wide, high)), if (isBox && painted.isFromRight(line, laid)) field.width - left - wide else left, top)
        }
        layout(field.width, field.height) {
            field.place(0, 0)
            for ((box, left, top) in boxes) box.place(left, top)
        }
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.dots(painted: Painted, colors: ScoreColors) {
    val laid = painted.layout() ?: return
    for (line in painted.marks.lines) {
        if (line.kind != LineKind.BULLET && line.kind != LineKind.QUOTE) continue
        val row = painted.row(line, laid)
        val left = (DEEPER * line.level + 12.dp).toPx().let { if (painted.isFromRight(line, laid)) size.width - it else it }
        if (line.kind == LineKind.BULLET) drawCircle(colors.soft, 3.dp.toPx(), Offset(left, (laid.getLineTop(row) + laid.getLineBottom(row)) / 2))
        else laid.getLineForOffset(painted.without.inShown(line.to)).let { drawRect(colors.line, Offset(left, laid.getLineTop(row)), Size(3.dp.toPx(), laid.getLineBottom(it) - laid.getLineTop(row))) }
    }
}

@Composable
private fun Tick(line: Named, isOn: Boolean, isFromRight: Boolean, onTick: () -> Unit) {
    val shape = RoundedCornerShape(6.dp)
    Box(
        Modifier.toggleable(line.isDone, isOn, role = Role.Checkbox) { onTick() }.semantics { contentDescription = line.words.ifEmpty { "Empty item" } }.padding(horizontal = 13.dp),
        if (isFromRight) AbsoluteAlignment.CenterRight else AbsoluteAlignment.CenterLeft,
    ) {
        Box(Modifier.size(20.dp).background(if (line.isDone) colors.violet else Color.Transparent, shape).border(2.dp, if (line.isDone) colors.violet else colors.muted, shape), Alignment.Center) {
            if (line.isDone) SignIcon(Sign.CHECK, null, 16.dp, Color.White)
        }
    }
}