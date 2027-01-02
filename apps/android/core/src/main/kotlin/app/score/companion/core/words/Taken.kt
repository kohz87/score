package app.score.companion.core.words

/** What a text may have drawn: nothing (the person's own, or somebody else's), something once its reply is done, or now. */
enum class Draws { NOTHING, LATER, NOW }

/** A picture, a drawing or a page that the reply names. Score says where it stands in the text; it is asked for by its number. */
class Named(val n: Int, val from: Int, val to: Int, val words: String, val kind: String, val why: String? = null)

/** A block that is drawn. `isReady`: false while its reply is written. */
internal class TakenOut(val drawn: Drawn, val isReady: Boolean)

/**
 * The text without what is drawn in it, and by the number of its line what was taken out there. So a page of a thousand lines takes none of the
 * room that a message has for its words (`Budget`), and its own lines are never read as Markdown.
 */
internal class Taken(val lines: List<String>, val drawn: Map<Int, TakenOut> = emptyMap(), val named: Map<Int, List<Named>> = emptyMap())

/** So many of one text. The rest stays code. */
private const val MOST_DRAWN = 30
private const val MOST_NAMED = 50

internal fun takenOut(text: String, draws: Draws, named: List<Named>): Taken {
    if (draws == Draws.NOTHING) return Taken(text.split('\n'))
    val (rest, places) = withoutNamed(text, named)
    val lines = rest.split('\n')
    val kept = ArrayList<String>(lines.size)
    val drawn = mutableMapOf<Int, TakenOut>()
    val there = mutableMapOf<Int, List<Named>>()
    var n = 0
    while (n < lines.size) {
        val first = n++
        places[first]?.let { there[kept.size] = it }
        kept += lines[first]
        val fence = Fence.of(lines[first]) ?: continue
        val from = n
        while (n < lines.size && !fence.endsAt(lines[n])) n++
        val inside = lines.subList(from, n)
        // Until its end is there it can still become anything; what it is, its beginning says.
        val one = if (drawn.size < MOST_DRAWN) fence.drawn(inside, draws) else null
        if (one != null) drawn[kept.size - 1] = one
        for (line in from until n) {
            places[line]?.let { there.merge(if (one != null) kept.size - 1 else kept.size, it, List<Named>::plus) }
            if (one == null) kept += lines[line]
        }
        if (n < lines.size) {
            places[n]?.let { there.merge(kept.size, it, List<Named>::plus) }
            kept += lines[n++]
        }
    }
    return Taken(kept, drawn, there)
}

/** Places that don't fit the text are of another one: then none counts, and the text stays as it is. */
private fun withoutNamed(text: String, named: List<Named>): Pair<String, Map<Int, List<Named>>> {
    var at = 0
    val isRight = named.size <= MOST_NAMED && named.all { one -> (one.from in at..<one.to && one.to <= text.length && text.startsWith("![", one.from)).also { at = one.to } }
    if (named.isEmpty() || !isRight) return text to emptyMap()
    val rest = StringBuilder()
    val places = mutableMapOf<Int, List<Named>>()
    var line = 0
    at = 0
    for (one in named) {
        for (n in at until one.from) if (text[n] == '\n') line++
        rest.append(text, at, one.from)
        places.merge(line, listOf(one), List<Named>::plus)
        // The lines keep their numbers.
        for (n in one.from until one.to) if (text[n] == '\n') rest.append('\n').also { line++ }
        at = one.to
    }
    return rest.append(text, at, text.length).toString() to places
}

/** The line that begins a block of code: how far it is moved in, its signs and its language. */
internal class Fence private constructor(private val indent: Int, private val signs: String, val language: String) {
    fun endsAt(line: String): Boolean = signsOf(line)?.let { it[0] == signs[0] && it.length >= signs.length && line.trim().length == it.length } == true

    fun inside(line: String): String = line.drop(minOf(indent, indentOf(line)))

    fun drawn(lines: List<String>, draws: Draws): TakenOut? {
        val code = lines.joinToString("\n") { inside(it.removeSuffix("\r")) }
        if (draws == Draws.NOW) return drawnOf(language, code)?.let { TakenOut(it, true) }
        return drawnKindOf(language, code)?.let { TakenOut(Drawn(it, titleOf(it, code), code), false) }
    }

    companion object {
        fun of(line: String): Fence? = signsOf(line)?.let { signs -> Fence(indentOf(line), signs, line.trimStart().substring(signs.length).trim()) }

        private fun signsOf(line: String): String? {
            val rest = line.trimStart()
            val sign = rest.firstOrNull()?.takeIf { it == '`' || it == '~' } ?: return null
            val fence = rest.takeWhile { it == sign }
            // ```like this``` on one line is a word of code.
            return fence.takeIf { it.length >= 3 && (sign == '~' || '`' !in rest.substring(it.length)) }
        }
    }
}

internal fun indentOf(line: String): Int = line.indexOfFirst { it != ' ' }.let { if (it < 0) line.length else it }
