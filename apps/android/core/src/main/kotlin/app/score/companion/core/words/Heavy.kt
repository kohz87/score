package app.score.companion.core.words

// A browser draws what an SVG names as often as it is named, and a named piece may name others: thirty short lines can ask for more shapes
// than a phone has memory. What it comes to is counted first, by the text alone, as the web does (`svg-weight.ts` of the contract; `heavy-svg.json`
// has examples for both). The text is read as XML, for it is drawn as a picture. A name that isn't written plainly can't be counted, so it is heavy.
// What slips through all the same ends with the process that draws (`Turns`).

/** More elements than this, with every `<use>` and `url(#…)` followed, isn't drawn. */
private const val MOST = 200_000
/** Elements inside each other, or named by each other. */
private const val DEEPEST = 500
/** Far over the most, and far from the end of a Long when it is multiplied. */
private const val MUCH = 1_000_000_000L

/** Words that stand for others, attributes that stand nowhere, and styles from elsewhere. */
private val FROM_ELSEWHERE = Regex("<!(?:ENTITY|ATTLIST)|<\\?xml-stylesheet", RegexOption.IGNORE_CASE)
private const val URL = "url("
/** What an address may hold that can't be a drawing itself: dots, or a font. */
private const val HARMLESS = "(?:image/(?:png|jpe?g|gif|webp|avif)(?![a-z0-9_.+-])|font/|application/(?:x-)?font-|application/vnd\\.ms-fontobject)"
private val ORDINARY = Regex("[$GAPS]*data:[$GAPS]*$HARMLESS", RegexOption.IGNORE_CASE)
/** Any other document, wherever an address can begin. */
private val DOCUMENT = Regex("(?:^|[$GAPS,;\"'(])data:[$GAPS]*(?!$HARMLESS)[a-z0-9_.+-]+/[a-z0-9_.+-]", RegexOption.IGNORE_CASE)
/** It is asked for by nobody here (a picture loads nothing), and names no piece. */
private val WEB = Regex("[$GAPS]*https?://", RegexOption.IGNORE_CASE)
private val IMPORT = Regex("@import(?![$GAPS]*+(?:url\\([$GAPS]*+)?[\"']?[$GAPS]*+https?://)", RegexOption.IGNORE_CASE)
private val UNPAINTED = setOf("linearGradient", "radialGradient", "stop")

/** A name that can't be told from another one, or an address that may hold a drawing. */
private class Unclear : Exception() { override fun fillInStackTrace(): Throwable = this }

private fun isGap(sign: Char) = sign == ' ' || sign == '\t' || sign == '\n' || sign == '\r'
private fun isOdd(sign: Char) = sign == '&' || sign == '%' || sign == '\\'
private fun mustBePlain(text: String) { if (text.any(::isOdd)) throw Unclear() }

// What may stand in a text a hundred thousand times is read by hand: on Android each further match of a `Regex` copies the whole text again.

/** Behind the digits that begin at `from`, at most so many of them. */
private fun endOfNumber(text: String, from: Int, most: Int = Int.MAX_VALUE, isHex: Boolean = false): Int {
    var at = from
    while (at < text.length && at - from < most && (text[at] in '0'..'9' || isHex && (text[at] in 'a'..'f' || text[at] in 'A'..'F'))) at++
    return at
}

private fun signOf(number: Int) = if (number == 0 || number > Char.MAX_VALUE.code) '?' else number.toChar()

/** As the browser reads it: what XML writes as a number, then what CSS does. Named references can't write a letter. */
internal fun undone(text: String): String = withoutEscapes(withoutReferences(text))

/** `&#65;` and `&#x41;`. */
private fun withoutReferences(text: String): String {
    if ("&#" !in text) return text
    val all = StringBuilder(text.length)
    var at = 0
    while (true) {
        val begin = text.indexOf("&#", at)
        if (begin < 0) return all.append(text, at, text.length).toString()
        all.append(text, at, begin)
        val isHex = text.startsWith("x", begin + 2, ignoreCase = true)
        val from = begin + if (isHex) 3 else 2
        val end = endOfNumber(text, from, if (isHex) 6 else 7, isHex)
        val isNumber = end > from && text.getOrNull(end) == ';'
        if (isNumber) all.append(signOf(text.substring(from, end).toInt(if (isHex) 16 else 10))) else all.append(text, begin, from)
        at = if (isNumber) end + 1 else from
    }
}

/** `\41 `, and `\(` for the sign itself. */
private fun withoutEscapes(text: String): String {
    if ('\\' !in text) return text
    val all = StringBuilder(text.length)
    var at = 0
    while (true) {
        val begin = text.indexOf('\\', at)
        if (begin < 0) return all.append(text, at, text.length).toString()
        all.append(text, at, begin)
        val end = endOfNumber(text, begin + 1, 6, isHex = true)
        val next = text.getOrNull(end)
        val isEnd = next == '\r' || next == '\n' || next == PAGE_END
        if (end > begin + 1) all.append(signOf(text.substring(begin + 1, end).toInt(16)))
        else all.append(if (next == null || isEnd) '\\' else next)
        at = if (end > begin + 1) (if (isEnd || next == ' ' || next == '\t') end + 1 else end) else if (next == null || isEnd) end else end + 1
    }
}
private val PAGE_END = 12.toChar()

private fun urlsIn(css: String): Int {
    var count = 0
    var at = css.indexOf(URL, ignoreCase = true)
    while (at >= 0) at = css.indexOf(URL, at + URL.length, ignoreCase = true).also { count++ }
    return count
}

/** Letters and numbers of a path or of points; the `e` of 1e5 is none. */
internal fun cornersIn(path: String): Int {
    var count = 0
    var at = 0
    while (at < path.length) {
        var end = endOfNumber(path, at)
        if (path.getOrNull(end) == '.') endOfNumber(path, end + 1).let { if (end > at || it > end + 1) end = it }
        if (end > at) {
            count++
            if (path.startsWith("e", end, ignoreCase = true)) {
                val from = if (path.getOrNull(end + 1).let { it == '-' || it == '+' }) end + 2 else end + 1
                endOfNumber(path, from).let { if (it > from) end = it }
            }
            at = end
        } else if (path[at++].let { (it in 'a'..'z' || it in 'A'..'Z') && it != 'e' && it != 'E' }) count++
    }
    return count
}

/** The name in one address, or null. */
private fun nameIn(address: String): String? {
    // Most name a piece of their own drawing and nothing else.
    val isElsewhere = ':' in address
    if (isElsewhere && (ORDINARY.matchesAt(address, 0) || WEB.matchesAt(address, 0))) return null
    mustBePlain(address)
    if (isElsewhere && DOCUMENT.containsMatchIn(address)) throw Unclear()
    return if ('#' in address) address.substringAfter('#').trim(::isGap) else null
}

/** What each `url(…)` names, in a style or in an attribute. */
private fun namesIn(css: String): List<String> {
    if (css.none { it == '(' || it == '&' || it == '\\' } && !css.contains("data:", ignoreCase = true)) return emptyList()
    val read = undone(css)
    // A browser takes the ends of lines out of an address.
    val flat = read.filterNot { it == '\t' || it == '\r' || it == '\n' }
    if (flat.contains("data:", ignoreCase = true) && DOCUMENT.containsMatchIn(flat)) throw Unclear()
    if (read !== css && urlsIn(read) > urlsIn(css)) throw Unclear()
    val names = ArrayList<String>()
    var at = 0
    while (true) {
        at = css.indexOf(URL, at, ignoreCase = true).let { if (it < 0) return names else it + URL.length }
        while (at < css.length && isGap(css[at])) at++
        val quote = css.getOrNull(at)?.takeIf { it == '"' || it == '\'' }
        if (quote != null) at++
        val end = css.indexOf(quote ?: ')', at).let { if (it < 0) css.length else it }
        val address = css.substring(at, end)
        // The word `url(` stood in other words or in a comment, and may hide the next one.
        if ('(' in address && !ORDINARY.matchesAt(address, 0)) throw Unclear()
        nameIn(address)?.let(names::add)
        at = end
    }
}

private class Shape(val kind: String) {
    val isMove = kind == "set" || kind.startsWith("animate")
    val inside = ArrayList<Shape>(0)
    var id: String? = null
    var link: String? = null
    var names = emptyList<String>()
    /** Letters and numbers of its own path: a mark may stand at each corner. */
    var corners = 0L
    /** With all that is in it: how much it weighs, and how many elements and corners there are for what it hands down. */
    var weight = -1L
    var elements = 0L
    var allCorners = 0L
    var isOpen = false
}

/** Reads the text tag by tag. Each has its way through the text once. */
private class Reader(private val text: String) {
    val root = Shape("")
    val ids = HashMap<String, Shape>()
    /** What may be laid on every element: names in styles, in custom properties, and what an animation sets. */
    val laid = LinkedHashSet<String>()
    var painted = 0L
    private val twice = HashSet<String>()
    /** An id that isn't written plainly may be what a name means. */
    private var hasOddId = false
    private var hasMoves = false
    private val open = arrayListOf(root)
    private val styles = ArrayList<StringBuilder>()
    private val hasMarks = "marker" in text
    private var count = 0

    /** False: more than may be. */
    fun read(): Boolean {
        var at = 0
        while (true) {
            val tag = text.indexOf('<', at)
            say(at, if (tag < 0) text.length else tag)
            if (tag < 0) break
            // Broken from here on: a browser draws nothing of it either.
            at = when {
                text.startsWith("<!--", tag) -> behind("-->", tag + 4)
                text.startsWith("<![CDATA[", tag) -> behind("]]>", tag + 9).also { if (it > 0) say(tag + 9, it - 3) }
                text.startsWith("<?", tag) -> behind("?>", tag + 2)
                text.startsWith("<!", tag) -> behind(">", tag + 2)
                text.startsWith("</", tag) -> behind(">", tag + 2).also { close() }
                else -> element(tag + 1)
            }
            if (at < 0) break
            if (count > MOST || open.size > DEEPEST) return false
        }
        while (open.size > 1) close()
        return !isUnclear()
    }

    /** An id that nothing names may be written in any way, and stand there twice: charts are full of them. */
    private fun isUnclear(): Boolean {
        if (twice.isEmpty() && !hasOddId) return false
        val all = ArrayList(laid)
        val rest = arrayListOf(root)
        while (rest.isNotEmpty()) rest.removeAt(rest.lastIndex).let { rest += it.inside; all += it.names; it.link?.let(all::add) }
        return hasOddId && (hasMoves || all.isNotEmpty()) || all.any { it in twice }
    }

    private fun behind(end: String, from: Int) = text.indexOf(end, from).let { if (it < 0) -1 else it + end.length }

    /** Words that stand in a style itself. */
    private fun say(from: Int, to: Int) { if (open.last().kind == "style") styles.last().append(text, from, to) }

    private fun close() {
        if (open.size == 1) return
        if (open.removeAt(open.lastIndex).kind != "style") return
        val css = styles.removeAt(styles.lastIndex).toString()
        if (IMPORT.containsMatchIn(undone(css))) throw Unclear()
        laid += namesIn(css)
    }

    /** Where the next sign behind this tag stands; -1: it has no end. */
    private fun element(from: Int): Int {
        var at = endOfWord(from)
        val shape = Shape(text.substring(from, at).substringAfterLast(':'))
        val seen = HashSet<String>(8)
        while (true) {
            while (at < text.length && (isGap(text[at]) || text[at] == '/')) at++
            if (at >= text.length) return -1
            if (text[at] == '>') break
            val word = at
            at = endOfWord(at + 1)
            val name = text.substring(word, at)
            while (at < text.length && isGap(text[at])) at++
            if (text.getOrNull(at) != '=') continue
            at++
            while (at < text.length && isGap(text[at])) at++
            val quote = text.getOrNull(at) ?: return -1
            val isQuoted = quote == '"' || quote == '\''
            val begin = if (isQuoted) at + 1 else at
            val end = if (isQuoted) text.indexOf(quote, begin) else endOfWord(begin)
            if (end < 0) return -1
            at = if (isQuoted) end + 1 else end
            if (seen.add(name)) attribute(shape, name, begin, end)
        }
        count++
        if (shape.kind !in UNPAINTED) painted++
        if (shape.isMove) hasMoves = true
        shape.id?.let { id ->
            if (id.any(::isOdd)) hasOddId = true
            if (ids.put(id, shape) != null) twice += id
        }
        open.last().inside += shape
        if (text[at - 1] != '/') {
            open += shape
            if (shape.kind == "style") styles += StringBuilder()
        }
        return at + 1
    }

    private fun endOfWord(from: Int): Int {
        var at = from
        while (at < text.length && !isGap(text[at]) && text[at] != '>' && text[at] != '/' && text[at] != '=') at++
        return at
    }

    private fun attribute(shape: Shape, name: String, from: Int, to: Int) {
        if (name == "d" || name == "points") {
            if (hasMarks) shape.corners += cornersIn(text.substring(from, to))
            return
        }
        val value = text.substring(from, to)
        when (name.substringAfterLast(':')) {
            "id" -> if (name == "id") shape.id = value
            "href" -> if (shape.kind != "a") shape.link = nameIn(value) ?: shape.link
            else -> {
                // What an address is changed to.
                val set = if (shape.isMove) value.split(';').filter { it.trimStart(' ', '\t', '\r', '\n').startsWith('#') }.mapNotNull(::nameIn) else emptyList()
                val names = namesIn(value) + set
                if (names.isEmpty()) return
                if (shape.isMove || name == "style" && "--" in value) laid += names else shape.names += names
            }
        }
    }
}

/** What it all comes to, with every name followed. Each element is weighed once. */
private class Scales(private val ids: Map<String, Shape>, private val laid: List<Shape>) {
    fun weigh(shape: Shape?, depth: Int): Long {
        // One that names itself isn't drawn again.
        if (shape == null || shape.isOpen) return 0
        if (shape.weight >= 0) return shape.weight
        if (depth > 2 * DEEPEST) return MUCH
        shape.isOpen = true
        var sum = 1L
        var elements = 1L
        var corners = shape.corners
        fun hold(one: Shape?) {
            val isNew = one != null && !one.isOpen
            sum = minOf(MUCH, sum + weigh(one, depth + 1))
            if (one == null || !isNew) return
            elements = minOf(MUCH, elements + one.elements)
            corners = minOf(MUCH, corners + one.allCorners)
        }
        shape.inside.forEach(::hold)
        shape.link?.let { hold(ids[it]) }
        for (name in shape.names) ids[name]?.let { sum = minOf(MUCH, sum + times(weigh(it, depth + 1), elements + if (it.kind == "marker") corners else 0)) }
        if (shape.kind !in UNPAINTED) for (one in laid) sum = minOf(MUCH, sum + times(weigh(one, depth + 1), 1 + if (one.kind == "marker") shape.corners else 0))
        shape.isOpen = false
        shape.weight = sum
        shape.elements = elements
        shape.allCorners = corners
        return sum
    }

    private fun times(weight: Long, often: Long) = minOf(MUCH, weight * minOf(MUCH, often))
}

/** Whether this drawing would be more than a page can hold. One that can't be counted is. */
internal fun isHeavySvg(code: String): Boolean {
    if (FROM_ELSEWHERE.containsMatchIn(code)) return true
    return try {
        val all = Reader(code)
        if (!all.read()) return true
        val laid = all.laid.mapNotNull(all.ids::get)
        laid.size * all.painted > MOST || Scales(all.ids, laid).weigh(all.root, 0) > MOST
    } catch (_: Unclear) {
        true
    }
}
