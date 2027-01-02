package app.score.companion.core.words

/** What stands in a message, one under the other. `depth`: how far it is moved in, inside a list. */
sealed interface Block {
    val depth: Int

    data class Paragraph(val text: Marked, override val depth: Int = 0) : Block
    data class Heading(val level: Int, val text: Marked, override val depth: Int = 0) : Block

    /** `sign`: a dot, a number, or null with `isDone` for a box to tick. */
    data class Item(val sign: String, val isDone: Boolean?, val text: Marked, override val depth: Int) : Block

    /** Also HTML that is no whole page: it is shown and never run. */
    data class Code(val text: String, val language: String, override val depth: Int = 0) : Block
    data class Quote(val blocks: List<Block>, override val depth: Int = 0) : Block
    /** `more`: so many rows are left out. */
    data class Table(val head: List<Marked>, val rows: List<List<Marked>>, override val depth: Int = 0, val more: Int = 0) : Block
    data class Rule(override val depth: Int = 0) : Block

    /** Drawn in a space of its own, or its code in the same space. `isReady`: false while the reply is written. */
    class Drawing(val drawn: Drawn, val isReady: Boolean, override val depth: Int = 0) : Block

    /** What the reply names as a picture; its bytes are asked for by its number. */
    class Picture(val named: Named, override val depth: Int = 0) : Block
}

/**
 * What one message may take on the phone, all its parts together, counted while it is read. A message is written by others, and a short one
 * can ask for a lot: 60,000 signs hold 20,000 lines to draw, or a table of 30,000 cells.
 */
class Budget(
    private var blocks: Int = 300, private var cells: Int = 300, private var signs: Int = LONGEST_TEXT, private var lines: Int = 1_200, private var marks: Int = 1_000,
) {
    /** Something was left out: there is more of it in Score. */
    var isCut = false
        private set

    fun block(): Boolean = (blocks > 0).also { if (it) blocks -= 1 else isCut = true }

    fun row(length: Int): Boolean = (cells >= length).also { if (it) cells -= length }

    /** As much of the text as there is room for. */
    fun text(all: String): String {
        var end = minOf(all.length, signs)
        if (end < all.length && end > 0 && all[end - 1].isHighSurrogate()) end -= 1
        var n = 0
        while (n < end) if (all[n++] == '\n' && --lines <= 0) end = n - 1
        signs -= end
        if (end < all.length) isCut = true
        return all.substring(0, maxOf(0, end))
    }

    /** A link is a thing to press, and costs as much as eight words that only look different. */
    fun marked(text: String): Marked {
        val all = markedOf(text)
        val shown = all.spans.takeWhile { span ->
            marks -= if (span.mark == Mark.LINK) 8 else 1
            marks >= 0
        }
        if (shown.size < all.spans.size) isCut = true
        return if (shown.size == all.spans.size) all else Marked(all.text, shown)
    }

    fun cell(text: String): Marked = marked(if (text.length <= LONGEST_CELL) text else (text.take(LONGEST_CELL).trimEnd(Char::isHighSurrogate) + "…").also { isCut = true })
}

const val LONGEST_TEXT = 20_000
private const val LONGEST_CELL = 1_000
private const val DEEPEST_LIST = 6
private const val DEEPEST_QUOTE = 3
private const val MOST_COLUMNS = 30

/** Everything but the line's end that nobody sees, or that turns the direction of the text around. Persian words need U+200C, some signs U+200D. */
private val HIDDEN = Regex("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Zl}\\p{Zp}&&[^\\n\\u200c\\u200d]]")

/**
 * The Markdown that agents write, read by hand: no HTML, nothing loaded, nothing run. What it doesn't know stands there as it was written, and
 * one run over the text is enough, whatever the text holds. `draws`: a whole page, an SVG or a diagram in it is no code but something to draw.
 */
fun blocksOf(text: String, budget: Budget = Budget(), draws: Draws = Draws.NOTHING, named: List<Named> = emptyList()): List<Block> {
    val taken = takenOut(text, draws, named)
    return Blocks(seen(budget.text(taken.lines.joinToString("\n"))).split('\n'), 0, budget, taken).read()
}

private fun seen(text: String) = text.replace("\r\n", "\n").replace("\t", "    ").replace(HIDDEN, "")

/** The code of a drawing, as much of it as a message may have. `isCut`: it goes on. */
class ShownCode(val text: String, val isCut: Boolean)
fun shownCode(drawn: Drawn): ShownCode = Budget().let { budget -> seen(budget.text(drawn.text)).let { ShownCode(it, budget.isCut) } }

private class Blocks(private val lines: List<String>, private val inQuotes: Int, private val budget: Budget, private val taken: Taken = Taken(emptyList())) {
    private val waiting = ArrayDeque(taken.named.toList().sortedBy { it.first })
    private val found = mutableListOf<Block>()
    private var n = 0

    /** Of the list we are in: how far each level is moved in. */
    private val levels = ArrayDeque<Int>()
    private val depth get() = levels.size

    fun read(): List<Block> {
        var afterBlank = true
        while (n < lines.size) {
            pictures()
            val line = lines[n]
            if (line.isBlank()) {
                n++
                afterBlank = true
                continue
            }
            if (!budget.block()) return found
            val indent = indentOf(line)
            // After a gap only what is moved in still belongs to the list.
            if (afterBlank && itemOf(line) == null) while (levels.isNotEmpty() && indent <= levels.last()) levels.removeAt(levels.size - 1)
            when {
                Fence.of(line) != null -> fenced(line, indent)
                afterBlank && depth == 0 && indent >= 4 -> indented()
                headingOf(line) != null -> heading(line)
                isRule(line) -> found.add(Block.Rule(depth)).also { n++ }
                itemOf(line) != null -> item(line, indent)
                line[indent] == '>' && inQuotes < DEEPEST_QUOTE -> quote()
                isTable() -> table()
                isHtml(line) -> html()
                else -> found += Block.Paragraph(budget.marked(words(line.trim())), depth)
            }
            afterBlank = false
        }
        pictures()
        return found
    }

    /** Those named in the lines that were read: each stands under the words it was named in. */
    private fun pictures() {
        while (waiting.isNotEmpty() && waiting.first().first < n) for (one in waiting.removeFirst().second) if (budget.block()) found += Block.Picture(one, depth)
    }

    /** What was taken out of this line. Inside other code it is code like the rest. */
    private fun putBack(line: Int): List<String> = taken.drawn[line]?.let { seen(budget.text(it.drawn.text)).split('\n') }.orEmpty()

    private fun fenced(first: String, indent: Int) {
        levels.dropTo(indent)
        val fence = checkNotNull(Fence.of(first))
        val drawn = taken.drawn[n++]
        val inside = mutableListOf<String>()
        while (n < lines.size) {
            val line = lines[n++]
            if (fence.endsAt(line)) break
            inside += fence.inside(line)
            inside += putBack(n - 1)
        }
        found += if (drawn != null) Block.Drawing(drawn.drawn, drawn.isReady, depth) else Block.Code(inside.joinToString("\n"), fence.language, depth)
    }

    private fun indented() {
        val inside = mutableListOf<String>()
        while (n < lines.size && (lines[n].isBlank() || indentOf(lines[n]) >= 4)) inside += lines[n++].drop(4)
        found += Block.Code(inside.joinToString("\n").trimEnd(), "")
    }

    private fun heading(line: String) {
        levels.clear()
        val level = checkNotNull(headingOf(line))
        found += Block.Heading(level, budget.marked(line.trim().drop(level).trim().trimEnd('#').trim()))
        n++
    }

    private fun item(line: String, indent: Int) {
        while (levels.isNotEmpty() && levels.last() >= indent) levels.removeAt(levels.size - 1)
        if (levels.size < DEEPEST_LIST) levels.addLast(indent)
        val sign = checkNotNull(itemOf(line))
        val rest = line.substring(indent + sign.length).trim()
        val box = rest.length >= 3 && rest[0] == '[' && rest[2] == ']' && rest[1] in " xX" && (rest.length == 3 || rest[3] == ' ')
        val text = words(if (box) rest.drop(3).trim() else rest)
        found += Block.Item(if (sign[0].isDigit()) sign else "•", if (box) rest[1] != ' ' else null, budget.marked(text), depth - 1)
    }

    /** This line and those after it that begin nothing of their own. */
    private fun words(first: String): String {
        val all = StringBuilder(first)
        n++
        while (n < lines.size && !begins(lines[n])) all.append('\n').append(lines[n++].trim())
        return all.toString()
    }

    private fun begins(line: String) = line.isBlank() || Fence.of(line) != null || headingOf(line) != null || isRule(line) || itemOf(line) != null ||
        line[indentOf(line)] == '>' || isHtml(line) || isTable()

    private fun quote() {
        val inside = mutableListOf<String>()
        while (n < lines.size && lines[n].trimStart().startsWith('>')) inside += lines[n++].trimStart().drop(1).removePrefix(" ")
        found += Block.Quote(Blocks(inside, inQuotes + 1, budget).read(), depth)
    }

    private fun isTable(): Boolean {
        if (n + 1 >= lines.size || '|' !in lines[n] || '-' !in lines[n + 1]) return false
        return lines[n + 1].all { it in " |:-" } && cellsOf(lines[n + 1]).let { it.size == cellsOf(lines[n]).size && it.all { cell -> '-' in cell } }
    }

    private fun table() {
        val head = cellsOf(lines[n])
        val hasRoom = budget.row(head.size)
        val shown = if (hasRoom) head.map(::cell) else emptyList()
        n += 2
        val rows = mutableListOf<List<Marked>>()
        // Without its head it isn't one; then all of it is left out.
        var more = if (hasRoom) 0 else 1
        while (n < lines.size && lines[n].isNotBlank() && '|' in lines[n]) {
            val cells = cellsOf(lines[n++])
            if (more > 0 || !budget.row(maxOf(head.size, cells.size))) more += 1
            else rows += cells.map(::cell) + List(maxOf(0, head.size - cells.size)) { Marked("") }
        }
        found += Block.Table(shown, rows, depth, more)
    }

    private fun cell(text: String) = budget.cell(text.replace(BREAK, "\n"))

    private fun html() {
        val inside = mutableListOf<String>()
        while (n < lines.size && lines[n].isNotBlank()) inside += listOf(lines[n]) + putBack(n++)
        found += Block.Code(inside.joinToString("\n"), "html", depth)
    }

    private companion object {
        val BREAK = Regex("<br ?/?>")

        fun ArrayDeque<Int>.dropTo(indent: Int) {
            while (isNotEmpty() && last() >= indent) removeAt(size - 1)
        }

        fun headingOf(line: String): Int? {
            val rest = line.trimStart()
            val level = rest.takeWhile { it == '#' }.length
            return level.takeIf { it in 1..6 && (rest.length == it || rest[it] == ' ') }
        }

        fun isRule(line: String): Boolean {
            val sign = line.trimStart().firstOrNull() ?: return false
            return sign in "-*_" && line.all { it == sign || it == ' ' } && line.count { it == sign } >= 3
        }

        /** Its dot or number. */
        fun itemOf(line: String): String? {
            val from = indentOf(line)
            var to = from
            while (to < line.length && to - from < 9 && line[to] in '0'..'9') to++
            val isEnd = if (to == from) to < line.length && line[to] in "-*+" else to < line.length && line[to] in ".)"
            if (!isEnd || (to + 1 < line.length && line[to + 1] != ' ')) return null
            return line.substring(from, to + 1).takeUnless { isRule(line) }
        }

        fun isHtml(line: String): Boolean {
            val from = indentOf(line)
            if (line.getOrNull(from) != '<') return false
            val next = line.getOrNull(from + 1) ?: return false
            if (next == '!') return true
            val name = line.substring(from + 1).removePrefix("/").takeWhile { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it == '-' }
            val after = line.getOrNull(from + 1 + name.length + if (next == '/') 1 else 0)
            // <https://…> is an address.
            return name.isNotEmpty() && (after == null || after in " />")
        }

        /** Between the lines, but those of `code` and \| . What is too many stays together in the last. */
        fun cellsOf(line: String): List<String> {
            val row = line.trim().removePrefix("|").let { if (it.endsWith('|') && !it.endsWith("\\|")) it.dropLast(1) else it }
            val cells = mutableListOf<String>()
            val now = StringBuilder()
            var isCode = false
            var i = 0
            while (i < row.length) {
                val c = row[i]
                when {
                    c == '\\' && row.getOrNull(i + 1) == '|' -> now.append('|').also { i++ }
                    c == '|' && !isCode && cells.size < MOST_COLUMNS - 1 -> cells.add(now.toString().trim()).also { now.clear() }
                    else -> now.append(c).also { if (c == '`') isCode = !isCode }
                }
                i++
            }
            // A lone ` closes nothing.
            if (isCode && cells.size < MOST_COLUMNS - 1 && '|' in now) return cells + now.split('|').map(String::trim)
            return cells + now.toString().trim()
        }
    }
}
