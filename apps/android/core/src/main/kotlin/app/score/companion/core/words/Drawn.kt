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
private fun rule(pattern: String, vararg more: RegexOption) = Regex(pattern, setOf(RegexOption.IGNORE_CASE, *more))

private val LANGUAGE = Regex("^[A-Za-z0-9_+#.-]+")
private val SPACE = Regex("$GAP*")
private val PAGE = rule("(?:<!doctype html|<html)(?=[$GAPS>])")
private val DRAWING = rule("<svg(?=[$GAPS>])")
private val DRAWING_TYPE = rule("<!doctype svg[^<>\\[\\]]*>")
private val DRAWING_END = rule("</svg$GAP*>$GAP*\\z")

/** What a block is by its language and its beginning, also while the rest of it is still to come. Null: code, and it stays code. */
fun drawnKindOf(language: String, code: String): DrawnKind? {
    val word = LANGUAGE.find(language.trim())?.value.orEmpty().lowercase()
    if (word in DIAGRAMS) return DrawnKind.DIAGRAM
    if (word !in MARKED_UP) return null
    val start = beginOf(code, 0)
    if (PAGE.matchesAt(code, start)) return DrawnKind.PAGE
    val behindType = DRAWING_TYPE.matchAt(code, start)?.let { beginOf(code, it.range.last + 1) } ?: start
    return DrawnKind.DRAWING.takeIf { DRAWING.matchesAt(code, behindType) }
}

/** Behind what may stand before the first tag: a mark of the encoding, white space, comments, `<?xml … ?>`. */
private fun beginOf(code: String, from: Int): Int {
    var at = from
    while (true) {
        at = SPACE.matchAt(code, at)?.let { it.range.last + 1 } ?: at
        val end = if (code.startsWith("<!--", at)) "-->" else if (code.startsWith("<?xml", at)) "?>" else return at
        at = code.indexOf(end, at).also { if (it < 0) return code.length } + end.length
    }
}

/** The finished block, by the rule that the web has too (`drawnBlock` of the contract; `DrawnTest` has its examples). Null: it stays code. */
fun drawnOf(language: String, code: String): Drawn? {
    val kind = drawnKindOf(language, code) ?: return null
    val isRight = when (kind) {
        DrawnKind.DIAGRAM -> code.isNotBlank() && code.length <= LONGEST_DIAGRAM
        DrawnKind.PAGE -> !isTooLarge(code)
        DrawnKind.DRAWING -> !isTooLarge(code) && DRAWING_END.containsMatchIn(code.takeLast(100 + code.length - code.trimEnd().length)) && !isHeavySvg(code)
    }
    return if (isRight) Drawn(kind, titleOf(kind, code), code) else null
}

private fun isTooLarge(code: String) = code.length > LONGEST_BYTES || (code.length * 3L > LONGEST_BYTES && code.toByteArray().size > LONGEST_BYTES)

private val SCRIPT = rule("<!--|<script(?=[$GAPS/>])")
private val SOURCE = rule("[$GAPS/\"']src$GAP*=$GAP*(?:[\"']$GAP*)?(?!data:)[^$GAPS\"'>]")
private val IMPORTS = rule("\\b(?:from|import)$GAP*(?:\\($GAP*)?[\"'](?!data:)")

/**
 * Whether it has a script that stands outside itself, which no page gets here: most often nothing of it would be seen. A missing font or style sheet
 * changes only its look. The web has the same rule.
 */
fun needsFiles(page: String): Boolean {
    var at = 0
    while (true) {
        val found = SCRIPT.find(page, at) ?: return false
        val from = found.range.last + 1
        if (found.value == "<!--") {
            at = page.indexOf("-->", from).let { if (it < 0) return false else it }
            continue
        }
        val open = page.indexOf('>', from).let { if (it < 0) return false else it }
        val tag = page.substring(from, open + 1)
        if (SOURCE.containsMatchIn(tag)) return true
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

private val TAG = Regex("<[^<>]*>")
private val ENTITY = Regex("&(amp|lt|gt|quot|#39);")
private val ENTITIES = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "#39" to "'")
private val UNSEEN = Regex("[\\p{C}\\p{Z}$GAPS]+")

/** One line without tags, or "". */
private fun plainLine(html: String): String {
    val line = html.replace(TAG, " ").replace(ENTITY) { ENTITIES.getValue(it.groupValues[1]) }.replace(UNSEEN, " ").trim()
    return (if (line.codePointCount(0, line.length) <= LONGEST_TITLE) line else line.substring(0, line.offsetByCodePoints(0, LONGEST_TITLE))).trim()
}

private val HEADING = rule("<h([1-6])(?:$GAP[^<>]*)?>")

private fun firstHeading(page: String): String {
    var shown = page
    for ((begin, end) in listOf("<!--" to "-->", "<script" to "</script", "<style" to "</style")) shown = without(shown, begin, end)
    for (found in HEADING.findAll(shown)) {
        val from = found.range.last + 1
        val to = shown.indexOf("</h${found.groupValues[1]}", from, ignoreCase = true)
        if (to < 0) return ""
        plainLine(shown.substring(from, minOf(to, from + 2_000))).let { if (it.isNotEmpty()) return it }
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
