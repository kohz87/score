package app.score.companion.core

import app.score.companion.core.api.withoutUnseen
import app.score.companion.core.drawn.Walls
import app.score.companion.core.note.Kind
import app.score.companion.core.note.cellsOf
import app.score.companion.core.note.marksOf
import app.score.companion.core.note.piecesOf
import app.score.companion.core.words.Budget
import app.score.companion.core.words.Draws
import app.score.companion.core.words.GAPS
import app.score.companion.core.words.blocksOf
import app.score.companion.core.words.cornersIn
import app.score.companion.core.words.drawnKindOf
import app.score.companion.core.words.drawnOf
import app.score.companion.core.words.isWhite
import app.score.companion.core.words.needsFiles
import app.score.companion.core.words.undone
import kotlin.random.Random
import kotlin.system.measureTimeMillis
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * On Android each further match of a `Regex` copies the whole text, so a text of an agent is read by hand (PromisesTest keeps it so). The rules are
 * easier to read as the expressions they were; here each reader is held against its own.
 */
class ByHandTest {
    private fun rule(pattern: String) = Regex(pattern, RegexOption.IGNORE_CASE)
    private fun Random.words(most: Int, vararg of: String) = List(nextInt(most)) { one(of.toList()) }.joinToString("")

    @Test
    fun `every sign there is counts as unseen or as white space where it did`() {
        val all = Regex("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cn}\\p{Zl}\\p{Zp}&&[^\\n\\x{200c}\\x{200d}]]")
        val known = Regex("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Zl}\\p{Zp}&&[^\\n\\x{200c}\\x{200d}]]")
        val white = Regex("[$GAPS]")
        for (code in 0..Character.MAX_CODE_POINT) {
            val sign = String(Character.toChars(code))
            if (all.matches(sign) != withoutUnseen(sign).isEmpty() || known.matches(sign) != withoutUnseen(sign, isNew = false).isEmpty()) throw AssertionError("%x".format(code))
            if (sign.length == 1 && white.matches(sign) != isWhite(sign[0])) throw AssertionError("%x is white space".format(code))
        }
        forAll(2_000) { random ->
            val text = random.words(12, "a", "\n", 1.toChar().toString(), 0x202e.toChar().toString(), "😀", 0xd83d.toChar().toString(), String(Character.toChars(0xe0001)))
            assertEquals(text.replace(all, " "), withoutUnseen(text, " "))
        }
    }

    private val reference = rule("&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));")
    private val escape = rule("\\\\(?:([0-9a-f]{1,6})[ \\t\\r\\n\\f]?|([^\\r\\n\\f]))")
    private fun signOf(number: Int) = if (number == 0 || number > 0xffff) "?" else number.toChar().toString()

    @Test
    fun `numbers and escapes of a drawing become the signs they stand for`() = forAll(50_000) { random ->
        val text = random.words(12, "&#", "&", "#", "x", "X", ";", "\\", "4", "1", "0000", "fF", "g", " ", "\t", "\n", "\r", 12.toChar().toString(), "😀")
        val first = text.replace(reference) { signOf(it.groups[1]?.value?.toInt(16) ?: it.groupValues[2].toInt()) }
        assertEquals(text, first.replace(escape) { found -> found.groups[1]?.let { signOf(it.value.toInt(16)) } ?: found.groupValues[2] }, undone(text))
    }

    @Test
    fun `the corners of a path are its letters and its numbers`() = forAll(50_000) { random ->
        val path = random.words(14, "M", "h", "e", "E", "1", "20", ".", "-", "+", " ", ",", "z")
        assertEquals(path, rule("[a-df-z]|[-+]?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)(?:e[-+]?[0-9]+)?").findAll(path).count(), cornersIn(path))
    }

    private val script = rule("<!--|<script(?=[$GAPS/>])")
    private val source = rule("[$GAPS/\"']src[$GAPS]*=[$GAPS]*(?:[\"'][$GAPS]*)?(?!data:)[^$GAPS\"'>]")
    private val imports = rule("\\b(?:from|import)[$GAPS]*(?:\\([$GAPS]*)?[\"'](?!data:)[a-z./@#_~$]")

    private fun needed(page: String): Boolean {
        var at = 0
        while (true) {
            val found = script.find(page, at) ?: return false
            val from = found.range.last + 1
            if (found.value == "<!--") { at = page.indexOf("-->", from).let { if (it < 0) return false else it }; continue }
            val open = page.indexOf('>', from).let { if (it < 0) return false else it }
            val tag = page.substring(from, open + 1)
            if (source.containsMatchIn(tag)) return true
            at = page.indexOf("</script", open, ignoreCase = true).let { if (it < 0) page.length else it }
            if (tag.contains("module", ignoreCase = true) && imports.containsMatchIn(page.substring(open, at))) return true
        }
    }

    @Test
    fun `scripts are found where they were`() = forAll(50_000) { random ->
        val page = random.words(14, "<!--", "-->", "<script", "<SCRIPT ", "</script>", ">", " ", " src=", "a.js", "'", "data:", " type=module", "import ", "from", "(", "/", "<", "x")
        assertEquals(page, needed(page), needsFiles(page))
    }

    @Test
    fun `a year in quotes behind “from” is no file`() {
        fun module(text: String) = needsFiles("<html><script type=module>$text</script>")
        for (words in listOf("say('Sales from \"2024\"')", "label = `from \"2024\" to \"2025\"`", "say('from \" \"')", "import('data:text/javascript,1')")) assertEquals(words, false, module(words))
        for (words in listOf("import a from 'three'", "import a from \"./2024.js\"", "import '@a/b'", "import('/a.js')", "import('https://a.example/a.js')", "export * from '../a.js'", "import'#a'")) assertEquals(words, true, module(words))
    }

    private val page = rule("(?:<!doctype html|<html)(?=[$GAPS>])")
    private val drawing = rule("<svg(?=[$GAPS>])")
    private val type = rule("<!doctype svg[^<>\\[\\]]*>")
    private fun begin(code: String, from: Int): Int {
        var at = from
        while (true) {
            while (at < code.length && isWhite(code[at])) at++
            val end = if (code.startsWith("<!--", at)) "-->" else if (code.startsWith("<?xml", at)) "?>" else return at
            at = code.indexOf(end, at).also { if (it < 0) return code.length } + end.length
        }
    }

    @Test
    fun `a block is a page or a drawing by the same beginnings`() = forAll(50_000) { random ->
        val code = random.words(8, "<!--a-->", "<?xml a?>", " ", "\n", "<html", "<HTML>", "<!doctype html", "<!DOCTYPE svg", "<svg", "<svg>", ">", "[", "x", 0xa0.toChar().toString(), 0xfeff.toChar().toString())
        val start = begin(code, 0)
        val behind = type.matchAt(code, start)?.let { begin(code, it.range.last + 1) } ?: start
        assertEquals(code, if (page.matchesAt(code, start)) "PAGE" else if (drawing.matchesAt(code, behind)) "DRAWING" else null, drawnKindOf("html", code)?.name)
    }

    @Test
    fun `titles are found and read as they were`() = forAll(50_000) { random ->
        val tag = Regex("<[^<>]*>")
        val words = random.words(12, "&amp;", "&lt;", "&#39;", "&", "amp;", "lt;", "quot;", "#39;", "a")
        val read = words.replace(Regex("&(amp|lt|gt|quot|#39);")) { mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "#39" to "'").getValue(it.groupValues[1]) }
        assertEquals(words, read.ifEmpty { "Page" }, drawnOf("html", "<html><title>$words</title>")!!.title)

        val text = "<html>" + random.words(14, "<h1>", "<H1 a=b>", "</h1>", "<h2>", "</h2>", "<h3", "<h7>", "<hr>", ">", "<", "a", "b", " ")
        val first = rule("<h([1-6])(?:[$GAPS][^<>]*)?>").findAll(text).map { found ->
            val from = found.range.last + 1
            text.indexOf("</h${found.groupValues[1]}", from, ignoreCase = true).let { if (it < 0) null else text.substring(from, it).replace(tag, " ").replace(Regex(" +"), " ").trim() }
        }.firstOrNull { it != "" }
        assertEquals(text, first ?: "Page", drawnOf("html", text)!!.title)
    }

    /** A message may have thirty of them, and they are read while the screen waits. */
    @Test
    fun `of a title only the beginning is looked at, and of the headings only the first ten`() {
        fun diagram(title: String) = drawnOf("mermaid", "pie title $title")!!.title
        // Signs that nobody sees: each of them was taken out of the whole line.
        val unseen = 0x200b.toChar().toString()
        assertEquals("Costs", diagram("\"" + unseen.repeat(300) + "Costs\""))
        assertEquals("Diagram", diagram(unseen.repeat(401) + "Costs"))
        fun page(text: String) = drawnOf("html", "<html>$text")!!.title
        assertEquals("Costs", page("<h2> </h2>".repeat(9) + "<h1>Costs</h1>"))
        assertEquals("Page", page("<h2> </h2>".repeat(10) + "<h1>Costs</h1>"))
        assertEquals("Page", page("<h1>" + unseen.repeat(401) + "Costs</h1>"))
        // A picture in the heading takes none of it.
        assertEquals("Costs", page("<h1><svg><path d='${"M0 0".repeat(300)}'/></svg>\n Costs</h1>"))
    }

    @Test
    fun `links and frames of a page are quiet as they were`() = forAll(50_000) { random ->
        fun tag(names: String) = rule("<(/?(?:[^$GAPS<>/:]*:)?)(?:$names)(?=[$GAPS/>])")
        val text = random.words(12, "<", "</", "link", "LINK", "iframe", "frame", "portal", "fencedframe", "svg:", ":", "x", ">", "/", " ", "!entity", "!ENTITY a")
        assertEquals(text, text.replace(tag("link"), "<$1meta").replace(tag("iframe|frame|fencedframe|portal"), "<$1object").replace(rule("<!ENTITY"), "<!entity-"), Walls.quiet(text))
    }

    @Test
    fun `the line under a table's head is the same line`() = forAll(50_000) { random ->
        val line = random.words(10, "|", "-", "--", ":", " ", "\t")
        val head = "|" + "a|".repeat(cellsOf(line).size)
        val isRule = Regex("[ \\t]*\\|?[ \\t]*:?-+:?[ \\t]*(?:\\|[ \\t]*:?-+:?[ \\t]*)*\\|?[ \\t]*").matches(line)
        assertEquals("$head\n$line", isRule, piecesOf("$head\n$line\n")[0].kind == Kind.TABLE)
    }

    /** Ten times the text, and about ten times the time: nothing here goes over it again for each thing it finds. */
    @Test
    fun `a megabyte is read in a moment, whatever it is full of`() {
        fun full(part: String) = part.repeat(1_000_000 / part.length)
        fun blocks(text: String) = blocksOf(text, Budget(), Draws.NOW)
        fun code(language: String, text: String) = blocks("a\n```$language\n$text\n```\nb")
        val all = mapOf<String, () -> Any?>(
            "a label" to { code("svg", "<svg><text aria-label=\"${full("&#65;")}\"/></svg>") }, "comments first" to { code("html", full("<!---->") + "<html>") },
            "fences" to { blocks(full("```\n<\n```\n")) }, "headings" to { blocks(("```\n<html>" + "<h1> </h1>".repeat(2_000) + "\n```\n").repeat(40)) },
            "headings with one end" to { blocks(("```\n<html>" + "<h1>".repeat(4_900) + "</h1>\n```\n").repeat(40)) }, "scripts" to { needsFiles("<html>" + full("<script></script>")) },
            "links" to { Walls.page("<html>" + full("<link >")) }, "colons" to { Walls.page("<html>" + full("<a >")) }, "unseen" to { withoutUnseen(full(1.toChar() + "a")) },
            "html in a note" to { piecesOf(full("<a>\n\n")) }, "a list in a note" to { marksOf(full("- a\n")) }, "blanks under a pipe" to { piecesOf("a|b\n${full(" ")}x\n") },
        )
        all.values.forEach { it() }
        assertEquals(emptyMap<String, Long>(), all.mapValues { (_, read) -> measureTimeMillis { read() } }.filterValues { it > 1_000 })
        assertTrue(all.isNotEmpty())
    }
}
