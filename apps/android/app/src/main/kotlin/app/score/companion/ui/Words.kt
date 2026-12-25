package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.score.companion.core.words.Block
import app.score.companion.core.words.Mark
import app.score.companion.core.words.Marked
import app.score.companion.core.words.pageOf

private const val MOST_ROWS = 100

/** What an agent wrote, with its Markdown. `onLink` gets the address; nothing opens by itself, and nothing is loaded. */
@Composable
fun Words(text: String, onLink: (String) -> Unit) {
    val page = remember(text) { pageOf(text) }
    SelectionContainer {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Blocks(page.blocks, onLink)
            if (page.isCut) Text("This goes on. Open Score to read the rest.", color = colors.muted, style = Type.muted)
        }
    }
}

@Composable
private fun Blocks(blocks: List<Block>, onLink: (String) -> Unit): Unit = blocks.forEach { block ->
    val side = Modifier.padding(start = (block.depth * 18).dp)
    when (block) {
        is Block.Paragraph -> Line(block.text, onLink, side)
        is Block.Heading -> Line(block.text, onLink, side.padding(top = 4.dp).semantics { heading() }, if (block.level <= 2) Type.card else Type.strong)
        is Block.Item -> Row(side, Arrangement.spacedBy(8.dp)) {
            val isDone = block.isDone
            if (isDone == null) Text(block.sign, color = colors.muted, style = Type.body)
            else Text(if (isDone) "☑" else "☐", Modifier.semantics { contentDescription = if (isDone) "Done:" else "Open:" }, color = colors.muted, style = Type.body)
            Line(block.text, onLink, Modifier.weight(1f))
        }
        is Block.Code -> Code(block.text, side)
        is Block.Quote -> Row(side.height(IntrinsicSize.Min), Arrangement.spacedBy(10.dp)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(colors.line, RoundedCornerShape(2.dp)))
            Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) { Blocks(block.blocks, onLink) }
        }
        is Block.Table -> Table(block, onLink, side)
        is Block.Rule -> Box(side.fillMaxWidth().padding(vertical = 4.dp).height(1.dp).background(colors.line))
    }
}

@Composable
private fun Line(text: Marked, onLink: (String) -> Unit, modifier: Modifier = Modifier, style: TextStyle = Type.body) =
    Text(painted(text, onLink), modifier, style = style)

@Composable
private fun painted(text: Marked, onLink: (String) -> Unit): AnnotatedString {
    val colors = colors
    return remember(text, colors, onLink) {
        buildAnnotatedString {
            append(text.text)
            for (span in text.spans) {
                val address = span.address
                if (address != null) addLink(
                    LinkAnnotation.Clickable(address, TextLinkStyles(SpanStyle(color = colors.violetInk, textDecoration = TextDecoration.Underline))) { onLink(address) },
                    span.from, span.to,
                ) else addStyle(
                    when (span.mark) {
                        Mark.BOLD -> SpanStyle(fontWeight = FontWeight.SemiBold)
                        Mark.ITALIC -> SpanStyle(fontStyle = FontStyle.Italic)
                        Mark.STRIKE -> SpanStyle(textDecoration = TextDecoration.LineThrough)
                        else -> SpanStyle(fontFamily = FontFamily.Monospace, background = colors.raised)
                    },
                    span.from, span.to,
                )
            }
        }
    }
}

/** Long lines stay whole and move sideways. */
@Composable
fun Code(text: String, modifier: Modifier = Modifier) = Box(
    modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.card).border(1.dp, colors.line, RoundedCornerShape(12.dp))
        .horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 10.dp),
) { Text(text, style = Type.under.copy(fontFamily = FontFamily.Monospace), softWrap = false) }

/** Each column as wide as its words need, up to a limit; what is wider than the screen moves sideways, inside itself. */
@Composable
private fun Table(table: Block.Table, onLink: (String) -> Unit, modifier: Modifier) = Column(modifier) {
    val columns = maxOf(table.head.size, table.rows.maxOfOrNull { it.size } ?: 0)
    val shape = RoundedCornerShape(12.dp)
    val rows = table.rows.take(MOST_ROWS)
    Box(Modifier.clip(shape).border(1.dp, colors.line, shape).horizontalScroll(rememberScrollState())) {
        Grid(columns) {
            (listOf(table.head) + rows).forEachIndexed { n, row ->
                for (column in 0 until columns) Box(
                    Modifier.background(if (n == 0) colors.raised else colors.card).padding(horizontal = 12.dp, vertical = 8.dp),
                ) { Line(row.getOrElse(column) { Marked("") }, onLink, Modifier.widthIn(max = 240.dp), if (n == 0) Type.under.copy(fontWeight = FontWeight.SemiBold) else Type.under) }
            }
        }
    }
    if (table.rows.size > rows.size) Text("${table.rows.size - rows.size} more rows in Score.", Modifier.padding(top = 4.dp), color = colors.muted, style = Type.muted)
}

@Composable
private fun Grid(columns: Int, line: Dp = 1.dp, content: @Composable () -> Unit) = Layout(content, Modifier.background(colors.line)) { cells, _ ->
    val gap = line.roundToPx()
    val rows = cells.chunked(columns)
    val widths = (0 until columns).map { column -> rows.maxOf { it[column].maxIntrinsicWidth(Constraints.Infinity) } }
    val heights = rows.map { row -> row.withIndex().maxOf { (column, cell) -> cell.minIntrinsicHeight(widths[column]) } }
    val placed = rows.mapIndexed { n, row -> row.mapIndexed { column, cell -> cell.measure(Constraints.fixed(widths[column], heights[n])) } }
    layout(widths.sum() + gap * (columns - 1), heights.sum() + gap * (rows.size - 1)) {
        var y = 0
        placed.forEachIndexed { n, row ->
            var x = 0
            row.forEachIndexed { column, cell ->
                cell.placeRelative(x, y)
                x += widths[column] + gap
            }
            y += heights[n] + gap
        }
    }
}

/** For words that stand beside a picture that says the same. */
internal val Unspoken = Modifier.clearAndSetSemantics { }
