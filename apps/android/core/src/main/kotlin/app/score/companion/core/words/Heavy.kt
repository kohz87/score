package app.score.companion.core.words

// A browser draws what an SVG names as often as it is named, and a named piece may name others: thirty short lines can ask for more shapes
// than a phone has memory. What it comes to is counted first, by the text alone, as the web does (`svg-weight.ts` of the contract).

/** More elements than this, with every `<use>` and `url(#…)` followed, isn't drawn. */
private const val MOST = 200_000
/** Elements inside each other, or named by each other. */
private const val DEEPEST = 500

private val ID = Regex("(?:^|[$GAPS])(?:xml:)?id[$GAPS]*=[$GAPS]*(?:\"([^\"]*)\"|'([^']*)')", RegexOption.IGNORE_CASE)
private val NAMED = Regex("(?:href[$GAPS]*=[$GAPS]*[\"'][$GAPS]*|url\\([$GAPS]*[\"']?)#([^\"')$GAPS]+)", RegexOption.IGNORE_CASE)
private val STYLE = Regex("(?:[^$GAPS:]*:)?style(?:[$GAPS]|$)", RegexOption.IGNORE_CASE)
private fun namesIn(text: String) = if ('#' in text) NAMED.findAll(text).map { it.groupValues[1] }.toList() else emptyList()

private class Shape(val names: List<String>) {
    val inside = ArrayList<Shape>(0)
    var weight = -1L
    var isOpen = false
}

/** Where the tag that begins at `from` ends; a `>` in quotes is a word. -1: nowhere. */
private fun endOfTag(text: String, from: Int): Int {
    var quote = ' '
    for (at in from until text.length) {
        val sign = text[at]
        if (quote != ' ') {
            if (sign == quote) quote = ' '
        } else if (sign == '"' || sign == '\'') quote = sign
        else if (sign == '>') return at
    }
    return -1
}

/** Every element of the text, by what it is called. `styled`: what its styles name. */
private class Read(val root: Shape, val ids: Map<String, Shape>, val styled: Set<String>, val count: Int)

/** Null: more than may be. */
private fun read(text: String): Read? {
    val open = arrayListOf(Shape(emptyList()))
    val root = open[0]
    val ids = HashMap<String, Shape>()
    val styled = HashSet<String>()
    var count = 0
    var at = text.indexOf('<')
    while (at >= 0) {
        val over = if (text.startsWith("<!--", at)) "-->" else if (text.startsWith("<![CDATA[", at)) "]]>" else ""
        val end = if (over.isNotEmpty()) text.indexOf(over, at) else endOfTag(text, at)
        // Broken from here on: a browser draws nothing of it either.
        if (end < 0) break
        val tag = text.substring(at + 1, end)
        at = end + 1
        if (over.isEmpty() && !tag.startsWith('!') && !tag.startsWith('?')) {
            if (tag.startsWith('/')) {
                if (open.size > 1) open.removeAt(open.lastIndex)
            } else {
                if (++count > MOST || open.size > DEEPEST) return null
                val shape = Shape(namesIn(tag))
                ID.find(tag)?.let { ids[it.groups[1]?.value ?: it.groupValues[2]] = shape }
                open.last().inside += shape
                if (!tag.endsWith('/')) {
                    if (STYLE.matchesAt(tag, 0)) {
                        val close = text.indexOf("</", at)
                        if (close < 0) break
                        styled += namesIn(text.substring(at, close))
                        at = close
                    }
                    open += shape
                }
            }
        }
        at = text.indexOf('<', at)
    }
    return Read(root, ids, styled, count)
}

/** Whether this drawing would be more than a page can hold. One that can't be counted is. */
internal fun isHeavySvg(code: String): Boolean {
    // Words that stand for others, which may stand for others.
    if (code.contains("<!ENTITY", ignoreCase = true)) return true
    val all = read(code) ?: return true
    fun weigh(shape: Shape?, depth: Int): Long {
        // One that names itself isn't drawn again.
        if (shape == null || shape.isOpen) return 0
        if (shape.weight >= 0) return shape.weight
        if (depth > 2 * DEEPEST) return MUCH
        shape.isOpen = true
        var sum = 1L
        for (one in shape.inside) sum = minOf(MUCH, sum + weigh(one, depth + 1))
        for (name in shape.names) sum = minOf(MUCH, sum + weigh(all.ids[name], depth + 1))
        shape.isOpen = false
        shape.weight = sum
        return sum
    }
    val most = weigh(all.root, 0)
    // What a style names may be laid on every element.
    val laid = all.styled.fold(0L) { sum, name -> minOf(MUCH, sum + weigh(all.ids[name], 0)) }
    return most + laid * all.count > MOST
}

/** Far over the most, and far from the end of a Long when it is multiplied. */
private const val MUCH = 1_000_000_000L
