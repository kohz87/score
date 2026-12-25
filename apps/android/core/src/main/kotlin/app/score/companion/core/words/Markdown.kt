package app.score.companion.core.words

/** What stands in a message, one under the other. `depth`: how far it is moved in, inside a list. */
sealed interface Block {
    val depth: Int

    data class Paragraph(val text: Marked, override val depth: Int = 0) : Block
    data class Heading(val level: Int, val text: Marked, override val depth: Int = 0) : Block

    /** `sign`: a dot, a number, or null with `isDone` for a box to tick. */
    data class Item(val sign: String, val isDone: Boolean?, val text: Marked, override val depth: Int) : Block

    /** Also HTML: it is shown and never run. */
    data class Code(val text: String, val language: String, override val depth: Int = 0) : Block
    data class Quote(val blocks: List<Block>, override val depth: Int = 0) : Block
    data class Table(val head: List<Marked>, val rows: List<List<Marked>>, override val depth: Int = 0) : Block
    data class Rule(override val depth: Int = 0) : Block
}

/** `isCut`: there is more of it in Score. */
class Page(val blocks: List<Block>, val isCut: Boolean)

const val LONGEST_TEXT = 60_000
private const val DEEPEST_LIST = 6
private const val DEEPEST_QUOTE = 3
private const val MOST_COLUMNS = 30

/** Everything but the line's end that nobody sees, or that turns the direction of the text around. */
private val HIDDEN = Regex("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Zl}\\p{Zp}&&[^\\n\\u200d]]")

/**
 * The Markdown that agents write, read by hand: no HTML, nothing loaded, nothing run. What it doesn't know stands there as it was written, and
 * one run over the text is enough, whatever the text holds.
 */
fun pageOf(text: String): Page {
    val cut = if (text.length <= LONGEST_TEXT) text else text.take(if (text[LONGEST_TEXT - 1].isHighSurrogate()) LONGEST_TEXT - 1 else LONGEST_TEXT)
    val clean = cut.replace("\r\n", "\n").replace("\t", "    ").replace(HIDDEN, "")
    return Page(Blocks(clean.split('\n'), 0).read(), cut.length < text.length)
}

private class Blocks(private val lines: List<String>, private val inQuotes: Int) {
    private val found = mutableListOf<Block>()
    private var n = 0

    /** Of the list we are in: how far each level is moved in. */
    private val levels = ArrayDeque<Int>()
    private val depth get() = levels.size

    fun read(): List<Block> {
        var afterBlank = true
        while (n < lines.size) {
            val line = lines[n]
            if (line.isBlank()) {
                n++
                afterBlank = true
                continue
            }
            val indent = indentOf(line)
            // After a gap only what is moved in still belongs to the list.
            if (afterBlank && itemOf(line) == null) while (levels.isNotEmpty() && indent <= levels.last()) levels.removeAt(levels.size - 1)
            when {
                fenceOf(line) != null -> fenced(line, indent)
                afterBlank && depth == 0 && indent >= 4 -> indented()
                headingOf(line) != null -> heading(line)
                isRule(line) -> found.add(Block.Rule(depth)).also { n++ }
                itemOf(line) != null -> item(line, indent)
                line[indent] == '>' && inQuotes < DEEPEST_QUOTE -> quote()
                isTable() -> table()
                isHtml(line) -> html()
                else -> found += Block.Paragraph(markedOf(words(line.trim())), depth)
            }
            afterBlank = false
        }
        return found
    }

    private fun fenced(first: String, indent: Int) {
        levels.dropTo(indent)
        val fence = checkNotNull(fenceOf(first))
        val language = first.substring(indent + fence.length).trim()
        val inside = mutableListOf<String>()
        n++
        while (n < lines.size) {
            val line = lines[n++]
            val end = fenceOf(line)
            if (end != null && end[0] == fence[0] && end.length >= fence.length && line.trim().length == end.length) break
            inside += line.drop(minOf(indent, indentOf(line)))
        }
        found += Block.Code(inside.joinToString("\n"), language, depth)
    }

    private fun indented() {
        val inside = mutableListOf<String>()
        while (n < lines.size && (lines[n].isBlank() || indentOf(lines[n]) >= 4)) inside += lines[n++].drop(4)
        found += Block.Code(inside.joinToString("\n").trimEnd(), "")
    }

    private fun heading(line: String) {
        levels.clear()
        val level = checkNotNull(headingOf(line))
        found += Block.Heading(level, markedOf(line.trim().drop(level).trim().trimEnd('#').trim()))
        n++
    }

    private fun item(line: String, indent: Int) {
        while (levels.isNotEmpty() && levels.last() >= indent) levels.removeAt(levels.size - 1)
        if (levels.size < DEEPEST_LIST) levels.addLast(indent)
        val sign = checkNotNull(itemOf(line))
        val rest = line.substring(indent + sign.length).trim()
        val box = rest.length >= 3 && rest[0] == '[' && rest[2] == ']' && rest[1] in " xX" && (rest.length == 3 || rest[3] == ' ')
        val text = words(if (box) rest.drop(3).trim() else rest)
        found += Block.Item(if (sign[0].isDigit()) sign else "•", if (box) rest[1] != ' ' else null, markedOf(text), depth - 1)
    }

    /** This line and those after it that begin nothing of their own. */
    private fun words(first: String): String {
        val all = StringBuilder(first)
        n++
        while (n < lines.size && !begins(lines[n])) all.append('\n').append(lines[n++].trim())
        return all.toString()
    }

    private fun begins(line: String) = line.isBlank() || fenceOf(line) != null || headingOf(line) != null || isRule(line) || itemOf(line) != null ||
        line[indentOf(line)] == '>' || isHtml(line) || isTable()

    private fun quote() {
        val inside = mutableListOf<String>()
        while (n < lines.size && lines[n].trimStart().startsWith('>')) inside += lines[n++].trimStart().drop(1).removePrefix(" ")
        found += Block.Quote(Blocks(inside, inQuotes + 1).read(), depth)
    }

    private fun isTable(): Boolean {
        if (n + 1 >= lines.size || '|' !in lines[n] || '-' !in lines[n + 1]) return false
        return lines[n + 1].all { it in " |:-" } && cellsOf(lines[n + 1]).let { it.size == cellsOf(lines[n]).size && it.all { cell -> '-' in cell } }
    }

    private fun table() {
        val head = cellsOf(lines[n]).map(::cell)
        n += 2
        val rows = mutableListOf<List<Marked>>()
        while (n < lines.size && lines[n].isNotBlank() && '|' in lines[n]) {
            val cells = cellsOf(lines[n++]).map(::cell)
            rows += cells + List(maxOf(0, head.size - cells.size)) { Marked("") }
        }
        found += Block.Table(head, rows, depth)
    }

    private fun cell(text: String) = markedOf(text.replace(BREAK, "\n"))

    private fun html() {
        val inside = mutableListOf<String>()
        while (n < lines.size && lines[n].isNotBlank()) inside += lines[n++]
        found += Block.Code(inside.joinToString("\n"), "html", depth)
    }

    private companion object {
        val BREAK = Regex("<br ?/?>")

        fun ArrayDeque<Int>.dropTo(indent: Int) {
            while (isNotEmpty() && last() >= indent) removeAt(size - 1)
        }

        fun indentOf(line: String): Int = line.indexOfFirst { it != ' ' }.let { if (it < 0) line.length else it }

        fun fenceOf(line: String): String? {
            val rest = line.trimStart()
            val sign = rest.firstOrNull()?.takeIf { it == '`' || it == '~' } ?: return null
            val fence = rest.takeWhile { it == sign }
            // ```like this``` on one line is a word of code.
            return fence.takeIf { it.length >= 3 && (sign == '~' || '`' !in rest.substring(it.length)) }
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
