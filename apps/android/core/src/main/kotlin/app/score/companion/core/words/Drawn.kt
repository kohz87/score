package app.score.companion.core.words

/** What is drawn in the place of its code. `title`: when it has none of its own. */
enum class DrawnKind(val title: String) { PAGE("Page"), DRAWING("Drawing"), DIAGRAM("Diagram") }

/** A whole page, a whole SVG or a Mermaid diagram of a reply, as it was written. It is hostile until the walls stand around it (`drawn/Walls.kt`). */
data class Drawn(val kind: DrawnKind, val title: String, val text: String)

private const val LONGEST_BYTES = 1024 * 1024
private const val LONGEST_DIAGRAM = 20_000
private const val LONGEST_TITLE = 80
/** Both stand near the beginning of a page. */
private const val LOOKED_AT = 20_000
private val MARKED_UP = setOf("", "html", "htm", "xml", "svg")
private val DIAGRAMS = setOf("mermaid", "mmd")

/** White space as a browser means it. Android and the JVM each mean something else by `\s`. */
internal const val GAPS = "\\t\\n\\x0b\\f\\r \\x{a0}\\x{1680}\\x{2000}-\\x{200a}\\x{2028}\\x{2029}\\x{202f}\\x{205f}\\x{3000}\\x{feff}"
private const val GAP = "[$GAPS]"
internal fun isWhite(sign: Char): Boolean = when (sign.code) {
    in 9..13, 32, 0xa0, 0x1680, in 0x2000..0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff -> true
    else -> false
}
private fun rule(pattern: String, vararg more: RegexOption) = Regex(pattern, setOf(RegexOption.IGNORE_CASE, *more))

private val DRAWING_END = rule("</svg$GAP*>$GAP*\\z")

/** Whether this tag begins here: its name ends with white space or one of `ends`. */
private fun isTag(code: String, at: Int, tag: String, ends: String = ">"): Boolean =
    code.startsWith(tag, at, ignoreCase = true) && code.getOrNull(at + tag.length)?.let { it in ends || isWhite(it) } == true

/** What a block is by its language and its beginning, also while the rest of it is still to come. Null: code, and it stays code. */
fun drawnKindOf(language: String, code: String): DrawnKind? {
    val word = language.trim().takeWhile { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it in "_+#.-" }.lowercase()
    if (word in DIAGRAMS) return DrawnKind.DIAGRAM
    if (word !in MARKED_UP) return null
    val start = beginOf(code, 0)
    if (isTag(code, start, "<!doctype html") || isTag(code, start, "<html")) return DrawnKind.PAGE
    val typeEnd = if (code.startsWith("<!doctype svg", start, ignoreCase = true)) code.indexOfAny(charArrayOf('<', '>', '[', ']'), start + 1) else -1
    val behindType = if (typeEnd > 0 && code[typeEnd] == '>') beginOf(code, typeEnd + 1) else start
    return DrawnKind.DRAWING.takeIf { isTag(code, behindType, "<svg") }
}

/** Behind what may stand before the first tag: a mark of the encoding, white space, comments, `<?xml … ?>`. */
private fun beginOf(code: String, from: Int): Int {
    var at = from
    while (true) {
        while (at < code.length && isWhite(code[at])) at++
        val end = if (code.startsWith("<!--", at)) "-->" else if (code.startsWith("<?xml", at)) "?>" else return at
        at = code.indexOf(end, at).also { if (it < 0) return code.length } + end.length
    }
}

/**
 * The finished block, by the rule that the web has too (`drawnBlock` of the contract; `DrawnTest` has its examples). Null: it stays code.
 * Only `isTooMuch` isn't asked here: it takes its time, and this runs while the screen waits.
 */
fun drawnOf(language: String, code: String): Drawn? {
    val kind = drawnKindOf(language, code) ?: return null
    val isRight = when (kind) {
        DrawnKind.DIAGRAM -> code.isNotBlank() && code.length <= LONGEST_DIAGRAM
        DrawnKind.PAGE -> !isTooLarge(code)
        DrawnKind.DRAWING -> !isTooLarge(code) && DRAWING_END.containsMatchIn(code.takeLast(100 + code.length - code.trimEnd().length))
    }
    return if (isRight) Drawn(kind, titleOf(kind, code), code) else null
}

/** More than a page can hold: its code is shown instead. Not for the main thread. */
fun isTooMuch(drawn: Drawn): Boolean = drawn.kind == DrawnKind.DRAWING && isHeavySvg(drawn.text)

private fun isTooLarge(code: String) = code.length > LONGEST_BYTES || (code.length * 3L > LONGEST_BYTES && code.toByteArray().size > LONGEST_BYTES)

private val SOURCE = rule("[$GAPS/\"']src$GAP*=$GAP*(?:[\"']$GAP*)?(?!data:)[^$GAPS\"'>]")
/** A file's name begins with a letter, a dot, a slash or one of these. `from "2024"` is only words. */
private val IMPORTS = rule("\\b(?:from|import)$GAP*(?:\\($GAP*)?[\"'](?!data:)[a-z./@#_~$]")

/**
 * Whether it has a script that stands outside itself, which no page gets here: most often nothing of it would be seen. A missing font or style sheet
 * changes only its look. The web has the same rule.
 */
fun needsFiles(page: String): Boolean {
    var at = 0
    while (true) {
        at = page.indexOf('<', at).let { if (it < 0) return false else it }
        if (page.startsWith("<!--", at)) {
            at = page.indexOf("-->", at + 4).let { if (it < 0) return false else it }
            continue
        }
        if (!isTag(page, at, "<script", "/>")) {
            at++
            continue
        }
        val open = page.indexOf('>', at).let { if (it < 0) return false else it }
        val tag = page.substring(at + "<script".length, open + 1)
        if (tag.contains("src", ignoreCase = true) && SOURCE.containsMatchIn(tag)) return true
        at = page.indexOf("</script", open, ignoreCase = true).let { if (it < 0) page.length else it }
        if (tag.contains("module", ignoreCase = true) && IMPORTS.containsMatchIn(page.substring(open, at))) return true
    }
}

private val TITLE = rule("<title(?:$GAP[^<>]*)?>([^<]{1,400})")
/** From the first shape on: shapes may have titles too, which aren't the drawing's. */
private val SHAPE = rule("<(?:g|a|path|rect|circle|ellipse|line|polyline|polygon|text|image|use|symbol|defs)[$GAPS/>]")

/** What stands above it, in one line. */
fun titleOf(kind: DrawnKind, code: String): String {
    if (kind == DrawnKind.DIAGRAM) return diagramTitle(code.take(LONGEST_DIAGRAM).trimStart()).ifEmpty { kind.title }
    val start = code.take(LOOKED_AT)
    val own = if (kind == DrawnKind.DRAWING) SHAPE.find(start)?.let { start.take(it.range.first) } ?: start else start
    val title = TITLE.find(own)?.let { plainLine(it.groupValues[1]) }.orEmpty()
    return title.ifEmpty { if (kind == DrawnKind.PAGE) firstHeading(start) else "" }.ifEmpty { kind.title }
}

/** As much of a title as is looked at. Thirty of them may stand in one message, and they are read while the screen waits. */
private const val LONGEST_READ = 400
/** `&` stands last: what comes of it is no entity again. */
private val ENTITIES = listOf("&lt;" to "<", "&gt;" to ">", "&quot;" to "\"", "&#39;" to "'", "&amp;" to "&")
private val UNSEEN = Regex("[\\p{C}\\p{Z}$GAPS]+")

/** Without its tags, and with one space for many. */
private fun withoutTags(html: String): String {
    val all = StringBuilder()
    var at = 0
    while (at < html.length) {
        val end = if (html[at] == '<') html.indexOfAny(charArrayOf('<', '>'), at + 1) else -1
        val isTag = end > 0 && html[end] == '>'
        if (!isTag && !isWhite(html[at])) all.append(html[at]) else if (!all.endsWith(' ')) all.append(' ')
        at = if (isTag) end + 1 else at + 1
    }
    return all.toString()
}

/** One line without tags, or "". */
private fun plainLine(html: String): String {
    val words = ENTITIES.fold(withoutTags(html).take(LONGEST_READ)) { all, (entity, sign) -> all.replace(entity, sign) }
    val line = words.replace(UNSEEN, " ").trim()
    return (if (line.codePointCount(0, line.length) <= LONGEST_TITLE) line else line.substring(0, line.offsetByCodePoints(0, LONGEST_TITLE))).trim()
}

/** A page whose first headings are all empty has none. */
private const val MOST_HEADINGS = 10

private fun firstHeading(page: String): String {
    var shown = page
    for ((begin, end) in listOf("<!--" to "-->", "<script" to "</script", "<style" to "</style")) shown = without(shown, begin, end)
    var at = 0
    var looked = 0
    while (looked < MOST_HEADINGS) {
        at = shown.indexOf("<h", at, ignoreCase = true).let { if (it < 0) return "" else it + 2 }
        val level = shown.getOrNull(at)
        if (level !in '1'..'6' || !isTag(shown, at - 2, "<h$level")) continue
        val from = shown.indexOfAny(charArrayOf('<', '>'), at) + 1
        if (from == 0 || shown[from - 1] == '<') continue
        val to = shown.indexOf("</h$level", from, ignoreCase = true).let { if (it < 0) return "" else it }
        plainLine(shown.substring(from, minOf(to, from + 2_000))).let { if (it.isNotEmpty()) return it }
        looked++
    }
    return ""
}

/** Without what isn't shown. */
private fun without(html: String, begin: String, end: String): String {
    val parts = mutableListOf<String>()
    var at = 0
    while (true) {
        val from = html.indexOf(begin, at, ignoreCase = true)
        parts += html.substring(at, if (from < 0) html.length else from)
        val to = if (from < 0) -1 else html.indexOf(end, from, ignoreCase = true)
        if (to < 0) return parts.joinToString(" ")
        at = to + end.length
    }
}

private val FRONT = Regex("---[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n[ \\t]*---")
private val FRONT_TITLE = Regex("^title:[ \\t]*([^$GAPS].*)$", RegexOption.MULTILINE)
private val SPOKEN_TITLE = Regex("^[ \\t]*accTitle[ \\t]*:[ \\t]*([^$GAPS].*)$", RegexOption.MULTILINE)
private val DRAWN_TITLE = Regex("^[ \\t]*(?:pie[ \\t]+(?:showData[ \\t]+)?)?title[ \\t]+([^$GAPS].*)$", RegexOption.MULTILINE)
private val QUOTED = Regex("$GAP*([\"'])(.*)\\1$GAP*")

private fun diagramTitle(start: String): String {
    val front = FRONT.matchAt(start, 0)
    val body = if (front != null) start.substring(front.range.last + 1) else start
    val found = front?.let { FRONT_TITLE.find(it.groupValues[1]) } ?: SPOKEN_TITLE.find(body) ?: DRAWN_TITLE.find(body) ?: return ""
    val title = found.groupValues[1]
    return plainLine(QUOTED.matchEntire(title)?.groupValues?.get(2) ?: title)
}
