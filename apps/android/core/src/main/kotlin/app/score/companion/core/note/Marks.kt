package app.score.companion.core.note

enum class LineKind { PLAIN, HEADING, BULLET, NUMBER, BOX, QUOTE }

/** One line without its end. Its mark, with the blanks before it, goes up to `words`. */
data class Line(val from: Int, val to: Int, val words: Int, val kind: LineKind, val level: Int = 0, val isDone: Boolean = false) {
    /** Drawn as a dot, a box or a bar at all times: the caret can't stand in this mark, and Backspace behind it takes it whole. */
    val isWhole: Boolean get() = kind == LineKind.BULLET || kind == LineKind.BOX || kind == LineKind.QUOTE
}

enum class Look { BOLD, ITALIC, STRIKE, CODE, LINK }
/** `target`: of a link only. */
data class Styled(val from: Int, val to: Int, val look: Look, val target: String? = null)
/** Stands where something isn't shown, and takes no room: a space of no width. */
val NO_WIDTH = 0x200B.toChar()

/**
 * Signs that only say how others look. A drawn mark (`isDrawn`) leaves one NO_WIDTH in its place, so that the word behind it doesn't touch it: a keyboard that
 * corrects that word would otherwise replace the mark with it.
 */
data class Hidden(val from: Int, val to: Int, val isDrawn: Boolean = false) {
    val shown: String get() = if (isDrawn) NO_WIDTH.toString() else ""
}

/** What a stretch looks like. `hidden` stands in order and nothing overlaps; the marks of lines are in `lines`. */
class Marks(val lines: List<Line>, val styled: List<Styled>, private val hidden: List<Hidden>) {
    /** What isn't shown now. The lines from `from` to `to`, where the caret or the selection is, show their marks; null: nobody writes here. */
    fun hiddenNow(from: Int? = null, to: Int? = from): List<Hidden> {
        val all = ArrayList<Hidden>(hidden.size + lines.size)
        var n = 0
        for (line in lines) {
            val isOpen = from != null && to != null && line.from <= to && line.to >= from
            if (line.words > line.from && line.kind != LineKind.NUMBER && (line.isWhole || !isOpen)) all += Hidden(line.from, line.words, line.isWhole)
            while (n < hidden.size && hidden[n].from < line.to) hidden[n++].let { if (!isOpen) all += it }
        }
        return all
    }

    /** The marks that the open lines show, to be painted muted. */
    fun openMarks(from: Int, to: Int): List<Hidden> {
        val away = hiddenNow(from, to).toSet()
        return hiddenNow().filter { it !in away }
    }
}

/** Places in a text, and in the same text without what is hidden. Every style of a stretch asks, for each letter: so it searches by halves. */
class Without(private val hidden: List<Hidden>) {
    /** How much shorter the text is before each hidden sign, and after the last. */
    private val less = IntArray(hidden.size + 1).also { for ((n, h) in hidden.withIndex()) it[n + 1] = it[n] + h.to - h.from - h.shown.length }

    /** How many of the hidden signs, from the first, are `before`. */
    private inline fun count(before: (Int) -> Boolean): Int {
        var low = 0
        var high = hidden.size
        while (low < high) { val n = (low + high) / 2; if (before(n)) low = n + 1 else high = n }
        return low
    }

    fun inShown(at: Int): Int {
        val n = count { hidden[it].from < at }
        return if (n > 0 && at < hidden[n - 1].to) hidden[n - 1].from - less[n - 1] else at - less[n]
    }

    /** The other way. Where signs are hidden, the place behind them: behind a list's mark, and after a bold word rather than in it. */
    fun inText(shown: Int): Int = shown + less[count { hidden[it].from + hidden[it].shown.length - less[it] <= shown }]
}

private val LINE = Regex("([ \\t]*)(?:([-*+] \\[([ xX])](?: |$))|([-*+] )|(\\d{1,9}[.)] )|(#{1,6} )|(> ?))", RegexOption.MULTILINE)

/** The line in which `at` stands. */
fun lineAt(text: CharSequence, at: Int): Line {
    val from = text.lastIndexOf('\n', at - 1) + 1
    return lineOf(text, from, text.indexOf('\n', at).let { if (it < 0) text.length else it })
}

private fun lineOf(text: CharSequence, from: Int, to: Int): Line {
    // Most lines have no mark; a look at the first sign says so.
    var first = from
    while (first < to && (text[first] == ' ' || text[first] == '\t')) first++
    if (first == to || (text[first] !in "-*+#>" && text[first] !in '0'..'9')) return Line(from, to, from, LineKind.PLAIN)
    // In the line alone: on Android a `Regex` copies the whole text that it is asked about, and a note has thousands of lines.
    val found = LINE.matchAt(text.substring(from, to), 0) ?: return Line(from, to, from, LineKind.PLAIN)
    val words = from + found.range.last + 1
    val blanks = found.groupValues[1]
    val deep = minOf(6, (blanks.length + blanks.count { it == '\t' }) / 2)
    fun has(n: Int) = found.groups[n] != null
    return when {
        has(2) -> Line(from, to, words, LineKind.BOX, deep, found.groupValues[3] != " ")
        has(4) -> Line(from, to, words, LineKind.BULLET, deep)
        has(5) -> Line(from, to, words, LineKind.NUMBER, deep)
        // With four blanks before it, it is no heading.
        has(6) -> if (blanks.length > 3) Line(from, to, from, LineKind.PLAIN) else Line(from, to, words, LineKind.HEADING, found.groupValues[6].length - 1)
        else -> Line(from, to, words, LineKind.QUOTE)
    }
}

fun marksOf(text: String): Marks {
    val lines = mutableListOf<Line>()
    val styled = mutableListOf<Styled>()
    val hidden = mutableListOf<Hidden>()
    var at = 0
    while (at <= text.length) {
        val end = text.indexOf('\n', at).let { if (it < 0) text.length else it }
        val line = lineOf(text, at, end)
        lines += line
        InLine(text, line.words, end, styled, hidden).read()
        at = end + 1
    }
    return Marks(lines, styled, hidden)
}

/** Bold, italic, struck out, code and links of one line. A mark never goes over a line's end, so a letter changes the look of one line. */
private class InLine(private val text: String, private var at: Int, private val end: Int, private val styled: MutableList<Styled>, private val hidden: MutableList<Hidden>) {
    /** A run of * _ or ~ of which `from` to `to` isn't used yet. */
    private class Run(val sign: Char, var from: Int, var to: Int)

    private val open = ArrayList<Run>()
    private val own = mutableListOf<Hidden>()
    /** The link we are in: where its words end, and where the text goes on. */
    private var linkEnd = -1
    private var goesOn = 0
    /** The next ] and the next ), each looked for once: a line full of brackets isn't searched again for each. The line's end: there is none. */
    private var bracket = -1
    private var round = -1
    /** How many runs of each sign are open. */
    private val waiting = IntArray(128)

    fun read() {
        while (at < end) step()
        own.sortBy { it.from }
        hidden += own
    }

    private fun hide(from: Int, to: Int) { if (to > from) own += Hidden(from, to) }

    private fun find(sign: Char, from: Int): Int {
        for (i in from until end) if (text[i] == sign) return i
        return -1
    }

    private fun bracketFrom(from: Int): Int { if (bracket < from) bracket = find(']', from).let { if (it < 0) end else it }; return bracket }
    private fun roundFrom(from: Int): Int { if (round < from) round = find(')', from).let { if (it < 0) end else it }; return round }

    private fun step() {
        val c = text[at]
        when {
            at == linkEnd -> { hide(at, goesOn); at = goesOn; linkEnd = -1 }
            c == '\\' && at + 1 < end && at + 1 != linkEnd && text[at + 1] in ESCAPED -> { hide(at, at + 1); at += 2 }
            c == '`' -> code()
            c == '[' && linkEnd < 0 && bracketFrom(at) < end -> if (!note() && !address()) at++
            c == '*' || c == '_' || c == '~' -> run(c)
            else -> at++
        }
    }

    private fun code() {
        val limit = if (linkEnd >= 0) linkEnd else end
        var from = at
        while (from < limit && text[from] == '`') from++
        val length = from - at
        var to = from
        while (to < limit) {
            if (text[to] != '`') { to++; continue }
            val first = to
            while (to < limit && text[to] == '`') to++
            if (to - first != length) continue
            hide(at, from)
            styled += Styled(from, first, Look.CODE)
            hide(first, to)
            at = to
            return
        }
        at = from
    }

    /** [[Another note]] and [[Another note|other words]]. */
    private fun note(): Boolean {
        if (!text.startsWith("[[", at)) return false
        val close = bracketFrom(at + 2)
        if (close + 1 >= end || text[close + 1] != ']' || find('[', at + 2) in 0 until close) return false
        val target = text.substring(at + 2, close)
        if (target.isBlank()) return false
        val words = target.indexOf('|').let { if (it < 0 || target.substring(it + 1).isBlank()) 0 else it + 1 }
        return link(at + 2 + words, close, close + 2, target.substringBefore('|'))
    }

    /** [words](address), but no picture. */
    private fun address(): Boolean {
        if (at > 0 && text[at - 1] == '!') return false
        val close = bracketFrom(at)
        if (close <= at + 1 || close + 1 >= end || text[close + 1] != '(' || find('[', at + 1) in 0 until close) return false
        val last = roundFrom(close)
        return last < end && link(at + 1, close, last + 1, text.substring(close + 2, last))
    }

    private fun link(from: Int, to: Int, next: Int, target: String): Boolean {
        hide(at, from)
        styled += Styled(from, to, Look.LINK, target)
        at = from
        linkEnd = to
        goesOn = next
        return true
    }

    private fun run(c: Char) {
        var to = at
        while (to < end && text[to] == c && to != linkEnd) to++
        val run = Run(c, at, to)
        val before = if (at > 0) text[at - 1] else ' '
        val after = if (to < end) text[to] else ' '
        at = to
        if ((c == '~' && run.to - run.from != 2) || run.to - run.from > 3) return
        // snake_case_names are names.
        val canClose = !before.isWhitespace() && !(c == '_' && after.isLetterOrDigit())
        val canOpen = !after.isWhitespace() && !(c == '_' && before.isLetterOrDigit())
        if (canClose) close(run)
        if (canOpen && run.from < run.to) { open += run; waiting[c.code]++ }
    }

    private fun close(run: Run) {
        if (waiting[run.sign.code] == 0) return
        var n = open.lastIndex
        while (n >= 0 && run.from < run.to) {
            val first = open[n]
            if (first.sign != run.sign || first.to == run.from) { n--; continue }
            val used = minOf(2, first.to - first.from, run.to - run.from)
            styled += Styled(first.to, run.from, if (run.sign == '~') Look.STRIKE else if (used == 2) Look.BOLD else Look.ITALIC)
            hide(first.to - used, first.to)
            hide(run.from, run.from + used)
            first.to -= used
            run.from += used
            // What was opened inside and not closed there stays as it is.
            while (open.lastIndex > n) waiting[open.removeAt(open.lastIndex).sign.code]--
            if (first.from == first.to) waiting[open.removeAt(n--).sign.code]--
        }
    }

    private companion object { const val ESCAPED = "\\`*_{}[]()#+-.!~|<>" }
}
