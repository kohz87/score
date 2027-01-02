package app.score.companion.core.note

/** `STRETCH`: paragraphs, headings, lists, boxes and quotes that follow each other; they share one field. */
enum class Kind {
    STRETCH, TABLE, CODE, HTML, PROPERTIES,

    /** One line with a picture in it, and perhaps words beside it. */
    PICTURE,
}

/** From `from` up to `to`, with the end of its last line. `isMore`: it goes on with the code of the piece above. */
data class Piece(val kind: Kind, val from: Int, val to: Int, val isMore: Boolean = false)

/**
 * The pieces of a note. They tile it: no gap, no overlap, and there is always one. They are only a view; nothing is ever written out from them.
 * A stretch ends at the first blank line after `longest` signs, and at any line's end after twice as many, so that a letter lays out little:
 * what a letter costs grows with the stretch it is in. `before`: where one was cut by its length until now. There it is cut again, so that some more
 * words in one stretch don't make others of all that follow.
 */
fun piecesOf(note: String, longest: Int = 1_500): List<Piece> = piecesOf(NoteText(note), longest)

fun piecesOf(note: NoteText, longest: Int = 1_500, before: List<Int> = emptyList()): List<Piece> = Tiler(note.text, note.pictures.map { it.at }, longest, before).read()

/** The first of these cuts that parts something of a good length from what begins at `from`. */
internal fun List<Int>.cutAfter(from: Int, longest: Int): Int? = firstOrNull { it - from >= longest / 3 }?.takeIf { it - from <= longest * 2 }

private class Tiler(private val note: String, private val pictures: List<Int>, private val longest: Int, private val before: List<Int>) {
    private val pieces = mutableListOf<Piece>()
    private var stretch = 0

    fun read(): List<Piece> {
        var at = propertiesEnd()
        if (at > 0) add(Kind.PROPERTIES, 0, at)
        while (at < note.length) {
            val next = lineEnd(at)
            val own = startsAt(at, next)
            if (own == null) {
                val size = next - stretch
                val known = before.cutAfter(stretch, longest)?.takeIf { it >= next }
                if (next == known || size >= longest * 2 || (size >= longest && known == null && isBlank(at, next))) add(Kind.STRETCH, stretch, next)
                at = next
                continue
            }
            if (at > stretch) add(Kind.STRETCH, stretch, at)
            add(own.first, at, own.second)
            at = own.second
        }
        // Below a table at the end there is a line to write on, once the table's own line has ended.
        if (note.length > stretch || pieces.isEmpty() || (pieces.last().kind != Kind.STRETCH && note.endsWith('\n'))) add(Kind.STRETCH, stretch, note.length)
        return pieces
    }

    private fun add(kind: Kind, from: Int, to: Int) {
        pieces += Piece(kind, from, to)
        stretch = to
    }

    /** Behind the end of the line that `at` stands in. */
    private fun lineEnd(at: Int): Int = note.indexOf('\n', at).let { if (it < 0) note.length else it + 1 }

    private fun isBlank(from: Int, to: Int): Boolean = (from until to).all { note[it].isWhitespace() }

    private fun hasPipe(from: Int, to: Int): Boolean = (from until to).any { note[it] == '|' }

    private fun words(from: Int, to: Int): String = note.substring(from, to).trimEnd('\n', '\r')

    private fun propertiesEnd(): Int {
        var at = lineEnd(0)
        if (words(0, at).trimEnd() != "---" || at == note.length) return 0
        while (at < note.length) {
            val next = lineEnd(at)
            if (words(at, next).trimEnd().let { it == "---" || it == "..." }) return next
            at = next
        }
        return 0
    }

    private fun startsAt(at: Int, next: Int): Pair<Kind, Int>? = ownAt(at, next) ?: if (pictures.any { it in at until next }) Kind.PICTURE to next else null

    private fun ownAt(at: Int, next: Int): Pair<Kind, Int>? {
        var first = at
        while (first < next && note[first] == ' ') first++
        if (first == next || first - at > 3) return null
        return when (note[first]) {
            '`', '~' -> fenceEnd(words(first, next), next)?.let { Kind.CODE to it }
            // In the line alone: on Android a `Regex` copies the whole text that it is asked about.
            '<' -> if (HTML.matchesAt(note.substring(first, next), 0)) Kind.HTML to rows(next) { from, to -> !isBlank(from, to) } else null
            else -> if (next < note.length && hasPipe(at, next) && isRule(at, next)) Kind.TABLE to rows(lineEnd(next), ::hasPipe) else null
        }
    }

    /** Below the head stands the line of dashes, with as many cells. */
    private fun isRule(at: Int, next: Int): Boolean {
        val rule = words(next, lineEnd(next))
        return isRule(rule) && cellsOf(rule).size == cellsOf(words(at, next)).size
    }

    /** `| :-- | --: |`, also without the lines at its ends. */
    private fun isRule(line: String): Boolean = line.trimBlanks().removePrefix("|").removeSuffix("|").split('|')
        .all { it.trimBlanks().removePrefix(":").removeSuffix(":").run { isNotEmpty() && all { sign -> sign == '-' } } }

    private fun String.trimBlanks() = trim(' ', '\t')

    private fun rows(from: Int, belongs: (Int, Int) -> Boolean): Int {
        var at = from
        while (at < note.length) {
            val next = lineEnd(at)
            if (!belongs(at, next)) return at
            at = next
        }
        return at
    }

    private fun fenceEnd(first: String, next: Int): Int? {
        val sign = first[0]
        val length = first.takeWhile { it == sign }.length
        if (length < 3 || (sign == '`' && '`' in first.drop(length))) return null
        var at = next
        while (at < note.length) {
            val end = lineEnd(at)
            val line = words(at, end).trim()
            if (line.length >= length && line.all { it == sign }) return end
            at = end
        }
        return at
    }

    private companion object {
        val HTML = Regex("<(?:!--|/?[A-Za-z][A-Za-z0-9-]*(?=[\\s/>]))")
    }
}

/** Where a field for piece `n` ends: the end of its last line belongs to the note, not to the field, as long as another piece follows. */
fun List<Piece>.fieldEnd(note: String, n: Int): Int {
    val piece = this[n]
    if (n == lastIndex || piece.to == piece.from || note[piece.to - 1] != '\n') return piece.to
    return if (piece.to - 2 >= piece.from && note[piece.to - 2] == '\r') piece.to - 2 else piece.to - 1
}

/**
 * The same pieces after a change, without reading the note anew: the piece it happened in grows or shrinks, whatever is written there.
 * So nothing is torn from under a keyboard; the note is read anew when the person leaves the piece. `within`: whose field said it.
 */
fun List<Piece>.after(change: Change, within: Int? = null): List<Piece> {
    val more = change.insert.length - (change.to - change.from)
    val first = within ?: first(change)
    var last = first
    while (last < lastIndex && this[last].to < change.to) last++
    val grown = if (first == last) this[first].copy(to = this[first].to + more) else Piece(Kind.STRETCH, this[first].from, this[last].to + more)
    return subList(0, first) + grown + subList(last + 1, size).map { it.copy(from = it.from + more, to = it.to + more) }
}

/** The first piece that the change is in. What only goes in between two stands at the end of the upper one. */
internal fun List<Piece>.first(change: Change): Int = indexOfFirst { change.from >= it.from && (change.from < it.to || change.to == change.from && change.from == it.to) }.let { if (it < 0) lastIndex else it }
