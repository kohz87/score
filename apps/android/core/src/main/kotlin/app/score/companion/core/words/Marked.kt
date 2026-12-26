package app.score.companion.core.words

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

enum class Mark { BOLD, ITALIC, CODE, STRIKE, LINK }

/** `address`: for a link only. */
data class Span(val from: Int, val to: Int, val mark: Mark, val address: String? = null)

/** Words, and which of them look different. */
data class Marked(val text: String, val spans: List<Span> = emptyList())

/** Where a link leads, or null when the app opens no such thing. A name in front of an @ is a way to look like somebody else. */
fun addressOf(text: String): HttpUrl? = text.takeIf { it.length <= 2_000 }?.toHttpUrlOrNull()?.takeIf { it.username.isEmpty() && it.password.isEmpty() }

fun markedOf(text: String): Marked = Marks(text).read()

/** Bold, italic, code, struck out, links. One run from left to right; each sign is looked at a fixed number of times. */
private class Marks(private val text: String) {
    /** A run of * or _ or ~ : `left` of them weren't used and stay as they are. */
    private class Run(val at: Int, var left: Int)
    private class Made(val from: Int, val to: Int, val mark: Mark, val address: String?)

    private val out = StringBuilder()
    /** Runs of signs, by where they stand in `out`; there they take no room until it is known how many are left. */
    private val runs = mutableListOf<Run>()
    private val open = mapOf('*' to ArrayDeque<Int>(), '_' to ArrayDeque(), '~' to ArrayDeque())
    private val signs = mutableListOf<Char>()
    /** `from` and `to` as numbers of runs for * _ ~, as places in `out` for the rest. */
    private val byRun = mutableListOf<Made>()
    private val byPlace = mutableListOf<Made>()

    private val closing = brackets()
    private val nextTicks = ticks()

    /** The link we are in: its words end at `linkEnd`. */
    private var linkEnd = -1
    private var linkFrom = 0
    private var linkGoesOn = 0
    private var address = ""
    /** What was looked at as an address and is none isn't looked at again from each of its signs. */
    private var noLinkBefore = 0

    fun read(): Marked {
        var i = 0
        while (i < text.length) i = step(i)
        return build()
    }

    /** Reads what stands at `i`; where to go on. */
    private fun step(i: Int): Int {
        if (i == linkEnd) {
            byPlace += Made(linkFrom, out.length, Mark.LINK, address)
            linkEnd = -1
            return linkGoesOn
        }
        val c = text[i]
        return when {
            c == '\\' && i + 1 < text.length && text[i + 1] in ESCAPED && i + 1 != linkEnd -> plain(text[i + 1], i + 2)
            c == '`' -> code(i)
            c in open -> run(i, c)
            c == '!' && text.getOrNull(i + 1) == '[' && startLink(i + 1) -> i + 2
            c == '[' && startLink(i) -> i + 1
            c == 'h' && linkEnd < 0 && (i == 0 || !text[i - 1].isLetterOrDigit()) -> bareLink(i) ?: plain(c, i + 1)
            else -> plain(c, i + 1)
        }
    }

    private fun plain(c: Char, next: Int): Int {
        out.append(c)
        return next
    }

    private fun code(i: Int): Int {
        // The rest of a run whose first sign was escaped begins nothing.
        val (length, end) = nextTicks[i] ?: return plain('`', i + 1)
        if (end == null || (linkEnd in 0..end)) {
            // Together, or the rest of them would look like a shorter run.
            out.append(text, i, i + length)
            return i + length
        }
        val inside = text.substring(i + length, end).let { if (it.length > 2 && it.startsWith(' ') && it.endsWith(' ') && it.isNotBlank()) it.substring(1, it.length - 1) else it }
        byPlace += Made(out.length, out.length + inside.length, Mark.CODE, null)
        out.append(inside)
        return end + length
    }

    private fun run(i: Int, c: Char): Int {
        var end = i
        while (end < text.length && text[end] == c && end != linkEnd) end++
        val count = end - i
        val before = text.getOrNull(i - 1)
        val after = text.getOrNull(end)
        if ((c == '~' && count != 2) || count > 3) {
            out.append(text, i, end)
            return end
        }
        var opens = after != null && !after.isWhitespace()
        var closes = before != null && !before.isWhitespace()
        // snake_case_names are names.
        if (c == '_') {
            opens = opens && before?.isLetterOrDigit() != true
            closes = closes && after?.isLetterOrDigit() != true
        }
        val own = runs.size
        val run = Run(out.length, count)
        runs += run
        signs += c
        if (closes) close(c, own, run)
        if (opens && run.left > 0) open.getValue(c).addLast(own)
        return end
    }

    private fun close(c: Char, own: Int, run: Run) {
        val waiting = open.getValue(c)
        while (run.left > 0 && waiting.isNotEmpty()) {
            val first = waiting.last()
            val other = runs[first]
            val used = if (c == '~') 2 else minOf(2, run.left, other.left)
            // What stands right beside it holds no words between.
            if (other.at == run.at) break
            byRun += Made(first, own, if (c == '~') Mark.STRIKE else if (used == 2) Mark.BOLD else Mark.ITALIC, null)
            other.left -= used
            run.left -= used
            if (other.left == 0) waiting.removeAt(waiting.size - 1)
            // What was opened inside and not closed there stays as it is.
            for ((sign, all) in open) if (sign != c) while (all.isNotEmpty() && all.last() > first) all.removeAt(all.size - 1)
        }
    }

    /** `at`: its bracket. */
    private fun startLink(at: Int): Boolean {
        val end = closing[at]
        if (linkEnd >= 0 || end < at + 2 || text.getOrNull(end + 1) != '(') return false
        var to = end + 2
        var deep = 1
        while (to < text.length && to - end < LONGEST_ADDRESS && text[to] != '\n') {
            if (text[to] == '(') deep++
            if (text[to] == ')' && --deep == 0) break
            to++
        }
        if (deep != 0) return false
        // Behind the address may stand a title in quotes.
        val url = addressOf(text.substring(end + 2, to).trim().substringBefore(' ').removeSurrounding("<", ">")) ?: return false
        linkEnd = end
        linkFrom = out.length
        linkGoesOn = to + 1
        address = url.toString()
        return true
    }

    private fun bareLink(from: Int): Int? {
        if (from < noLinkBefore) return null
        if (!text.startsWith("https://", from) && !text.startsWith("http://", from)) return null
        var to = from
        while (to < text.length && to - from < LONGEST_ADDRESS && !text[to].isWhitespace() && text[to] !in ENDS_ADDRESS) to++
        // A ) that nothing in the address opened belongs to the sentence.
        var extra = (from until to).sumOf { if (text[it] == ')') 1L else if (text[it] == '(') -1L else 0L }
        while (to > from && (text[to - 1] in ".,;:!?'*_~" || (text[to - 1] == ')' && extra-- > 0))) to--
        val url = addressOf(text.substring(from, to))
        if (url == null) {
            noLinkBefore = to
            return null
        }
        byPlace += Made(out.length, out.length + to - from, Mark.LINK, url.toString())
        out.append(text, from, to)
        return to
    }

    /** Now it is known which signs are left; they come back to where they stood. */
    private fun build(): Marked {
        val all = StringBuilder()
        val starts = IntArray(runs.size)
        val ends = IntArray(runs.size)
        /** How much room the runs before this one take. */
        val places = IntArray(runs.size)
        var from = 0
        var room = 0
        for ((n, run) in runs.withIndex()) {
            all.append(out, from, run.at)
            from = run.at
            starts[n] = all.length
            repeat(run.left) { all.append(signs[n]) }
            ends[n] = all.length
            room += run.left
            places[n] = room
        }
        all.append(out, from, out.length)
        val spans = byRun.map { Span(ends[it.from], starts[it.to], it.mark) } + byPlace.map {
            val first = runs.binarySearchBy(it.from + 1) { run -> run.at }.let { n -> firstAt(n, it.from + 1) }
            val last = runs.binarySearchBy(it.to) { run -> run.at }.let { n -> firstAt(n, it.to) }
            Span(it.from + if (first == 0) 0 else places[first - 1], it.to + if (last == 0) 0 else places[last - 1], it.mark, it.address)
        }
        return Marked(all.toString(), spans.filter { it.to > it.from }.sortedWith(compareBy({ it.from }, { -it.to })))
    }

    /** The first run that stands at `place` or behind it. */
    private fun firstAt(found: Int, place: Int): Int {
        var n = if (found < 0) -found - 1 else found
        while (n > 0 && runs[n - 1].at >= place) n--
        return n
    }

    /** For each [ its ], or -1. */
    private fun brackets(): IntArray {
        val ends = IntArray(text.length) { -1 }
        val waiting = ArrayDeque<Int>()
        for (i in text.indices) when (text[i]) {
            '[' -> waiting.addLast(i)
            ']' -> if (waiting.isNotEmpty()) ends[waiting.removeAt(waiting.size - 1)] = i
        }
        return ends
    }

    /** For each run of `: how long it is, and where the next one of the same length begins. */
    private fun ticks(): Map<Int, Pair<Int, Int?>> {
        val all = mutableListOf<Pair<Int, Int>>()
        var i = 0
        while (i < text.length) {
            val from = i
            while (i < text.length && text[i] == '`') i++
            if (i > from) all += from to i - from else i++
        }
        val next = HashMap<Int, Int>()
        val found = HashMap<Int, Pair<Int, Int?>>()
        for ((from, length) in all.asReversed()) {
            found[from] = length to next[length]
            next[length] = from
        }
        return found
    }

    private companion object {
        const val ESCAPED = "\\`*_{}[]()#+-.!~|<>\"'&$"
        const val ENDS_ADDRESS = "<>\"`|，。；：！？、）】》」"
        const val LONGEST_ADDRESS = 2_000
    }
}
