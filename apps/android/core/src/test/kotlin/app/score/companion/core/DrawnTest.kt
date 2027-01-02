package app.score.companion.core

import app.score.companion.core.words.Block
import app.score.companion.core.words.Budget
import app.score.companion.core.words.DrawnKind
import app.score.companion.core.words.Draws
import app.score.companion.core.words.LONGEST_TEXT
import app.score.companion.core.words.Named
import app.score.companion.core.words.blocksOf
import app.score.companion.core.words.drawnKindOf
import app.score.companion.core.words.drawnOf
import app.score.companion.core.words.isDrawn
import app.score.companion.core.words.isTooMuch
import app.score.companion.core.words.needsFiles
import app.score.companion.core.words.rowsOf
import app.score.companion.core.words.shownCode
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Which blocks are drawn, and where they stand among the words. The rule is the web's (`drawnBlock`). */
class DrawnTest {
    private fun kind(language: String, code: String) = drawnOf(language, code)?.takeUnless(::isTooMuch)?.kind
    private fun title(language: String, code: String) = drawnOf(language, code)?.title
    private fun show(block: Block): String = when (block) {
        is Block.Drawing -> "${block.drawn.kind}${if (block.isReady) "" else " later"}: ${block.drawn.title}"
        is Block.Picture -> "named ${block.named.n}"
        is Block.Code -> "code ${block.language}: ${block.text}"
        is Block.Paragraph -> block.text.text
        is Block.Item -> "- ${block.text.text}"
        is Block.Quote -> "quote[${block.blocks.joinToString("; ", transform = ::show)}]"
        else -> block::class.simpleName!!
    }
    private fun shown(text: String, draws: Draws = Draws.NOW, named: List<Named> = emptyList()) = blocksOf(text, Budget(), draws, named).map(::show)

    @Test
    fun `a whole page, a whole drawing and a diagram are drawn, and nothing else is`() {
        for (language in listOf("html", "HTM", "xml", "svg", "", "{.html}", "html title=x")) {
            assertEquals(language, DrawnKind.PAGE, kind(language, "<!DOCTYPE html>\n<p>x"))
            assertEquals(language, DrawnKind.PAGE, kind(language, "\n<!-- a --><?xml version='1.0'?> <HTML\tlang=en>"))
            assertEquals(language, DrawnKind.DRAWING, kind(language, "<svg viewBox='0 0 1 1'></svg >\n\n"))
            assertEquals(language, DrawnKind.DRAWING, kind(language, "<?xml version='1.0'?>\n<!DOCTYPE svg PUBLIC 'a' 'b'>\n<!-- c --><svg></svg>"))
        }
        assertEquals(DrawnKind.DIAGRAM, kind("Mermaid", "pie\n\"a\" : 1"))
        assertEquals(DrawnKind.DIAGRAM, kind("mmd", "graph TD"))
        for ((language, code) in listOf(
            "html" to "<p>a few lines</p>", "html" to "<htmlx>", "html" to "x<html>", "js" to "<html></html>", "svg" to "<svg><g/>", "svg" to "<svg></svg><p>", "" to "graph TD", "mermaid" to " \n ",
            "html" to "<!-- never closed <html>", "html" to "<body><svg></svg></body>", "text" to "<svg></svg>",
        )) assertNull("$language $code", kind(language, code))
    }

    @Test
    fun `what is too large or would be too much stays code`() {
        val page = "<html>"
        assertEquals(DrawnKind.PAGE, kind("html", page.padEnd(1024 * 1024, 'x')))
        assertNull(kind("html", page.padEnd(1024 * 1024 + 1, 'x')))
        // By its bytes, not by its signs.
        assertNull(kind("html", page.padEnd(600_000, 'é')))
        assertEquals(DrawnKind.DIAGRAM, kind("mermaid", "pie".padEnd(20_000, ' ')))
        assertNull(kind("mermaid", "pie".padEnd(20_001, ' ')))
        // Thirty short lines that ask for a thousand million shapes.
        val bomb = (1..10).joinToString("") { n -> "<g id='g$n'>" + "<use href='#g${n - 1}'/>".repeat(10) + "</g>" }
        assertNull(kind("svg", "<svg><g id='g0'><path/></g>$bomb</svg>"))
        // To count them takes time: until then it has the place of a drawing.
        assertEquals(DrawnKind.DRAWING, drawnOf("svg", "<svg><g id='g0'><path/></g>$bomb</svg>")?.kind)
        assertNull(kind("svg", "<!DOCTYPE svg [<!ENTITY a 'b'>]><svg>&a;</svg>"))
        assertNull(kind("svg", "<svg>" + "<g>".repeat(600) + "</g>".repeat(600) + "</svg>"))
        assertNull(kind("svg", "<svg><style>*{fill:url(#p)}</style><pattern id='p'>" + "<path/>".repeat(500) + "</pattern>" + "<path/>".repeat(500) + "</svg>"))
        // One that names itself, and a large honest chart.
        assertEquals(DrawnKind.DRAWING, kind("svg", "<svg><g id='a'><use href='#a'/></g></svg>"))
        assertEquals(DrawnKind.DRAWING, kind("svg", "<svg>" + "<path d='M0 0'/>".repeat(10_000) + "</svg>"))
    }

    /** Such a page was an empty box. What it says of it the web says too. */
    @Test
    fun `a page with a script from outside is known, and a missing font or style sheet is nothing`() {
        for (page in listOf(
            "<html><script src=\"https://cdn.example/chart.js\"></script>", "<html><link rel=stylesheet href=style.css><SCRIPT defer SRC=app.js></SCRIPT>", "<html><script>1</script><script\nsrc = 'a.js'>",
            "<html><script type=module>import * as T from 'three'</script>", "<html><script type=\"module\">await import(\"./a.js\")</script>",
        )) assertTrue(page, needsFiles(page))
        for (page in listOf(
            "<html><script>let a = '<script src=b.js>'</script>", "<html><!-- <script src=a.js></script> --><p>x", "<html><link rel=stylesheet href=https://fonts.example/a.css><style>@import 'b.css'</style>",
            "<html><script src=\"\"></script>", "<html><script src='data:text/javascript,1'></script>", "<html><script data-src=a.js>say('from \"a\"')</script>", "<html><img src=a.png><script", "<html><!-- <script src=a>",
        )) assertFalse(page, needsFiles(page))
        for (part in listOf("<script ", "<script>", "<!--", "from ", " ", "src=")) {
            val page = "<html><script type=module>from" + part.repeat(1_000_000 / part.length)
            assertTrue(part, kotlin.system.measureTimeMillis { needsFiles(page) } < 1_000)
        }
    }

    @Test
    fun `each has a title in one line`() {
        assertEquals("Costs & more", title("html", "<html><title lang=x> Costs &amp;\n more </title><h1>No</h1>"))
        assertEquals("In words", title("html", "<html><style><h1>no</h1></style><!-- <h1>no</h1> --><h2></h2><h3 class=a>In <b>words</b></h3>"))
        assertEquals("Page", title("html", "<html><p>x"))
        assertEquals("The year", title("svg", "<svg><title>The year</title></svg>"))
        assertEquals("Drawing", title("svg", "<svg><path><title>a point</title></path></svg>"))
        assertEquals("Costs", title("mermaid", "---\ntitle: \"Costs\"\n---\npie title No"))
        assertEquals("Spoken", title("mermaid", "graph TD\n accTitle: Spoken\n title No"))
        assertEquals("By month", title("mermaid", "pie showData title By month\n\"a\": 1"))
        assertEquals("Plan", title("mermaid", "gantt\n  title 'Plan'"))
        assertEquals("Diagram", title("mermaid", "graph TD\n a-->b"))
        assertEquals(80, title("html", "<html><title>" + "😀".repeat(90))!!.let { it.codePointCount(0, it.length) })
        assertEquals("a b", title("html", "<html><title>a${0x202e.toChar()}b"))
    }

    @Test
    fun `it stands where its code stood, and while the reply is written its place is kept`() {
        val text = "Before\n\n```html\n<html>\n\n# no heading\n```\nAfter\n- one\n  ```mermaid\n  pie title Two\n  ```\n\n~~~\n<p>\n~~~"
        assertEquals(listOf("Before", "PAGE: Page", "After", "- one", "DIAGRAM: Two", "code : <p>"), shown(text))
        assertEquals(listOf("Before", "PAGE later: Page", "After", "- one", "DIAGRAM later: Two", "code : <p>"), shown(text, Draws.LATER))
        assertEquals(listOf("PAGE later: Page"), shown("```html\n<!doctype html>\n<p>ha", Draws.LATER))
        assertEquals(listOf("DRAWING later: Drawing"), shown("```svg\n<svg>\n<path", Draws.LATER))
        // What others wrote, and what the person wrote, stays as it is.
        assertTrue(shown(text, Draws.NOTHING).none { "PAGE" in it || "DIAGRAM" in it })
        assertEquals(listOf("code html: <html>\n<p>"), blocksOf("```html\n<html>\n<p>\n```").map(::show))
    }

    @Test
    fun `a long page takes no room from the words, and its code is cut where a message is`() {
        val page = "<html>" + "<p>line</p>\n".repeat(20_000)
        val budget = Budget()
        val found = blocksOf("Before\n```html\n$page```\nAfter", budget, Draws.NOW)
        assertEquals(listOf("Before", "PAGE: Page", "After"), found.map(::show))
        assertFalse(budget.isCut)
        val code = shownCode((found[1] as Block.Drawing).drawn)
        assertTrue(code.isCut && code.text.length <= LONGEST_TEXT && code.text.startsWith("<html><p>line"))
    }

    @Test
    fun `each drawing has a row of its own`() {
        val rows = rowsOf(blocksOf("a\n\nb\n\n```mermaid\npie\n```\nc\n\n```mermaid\npie\n```\n```mermaid\npie\n```", Budget(), Draws.NOW))
        assertEquals(listOf(2, 1, 1, 1, 1), rows.map { it.size })
        assertTrue(rows.all { row -> row.size == 1 || row.none { it.isDrawn } })
    }

    private fun named(n: Int, text: String, what: String, from: Int = text.indexOf(what)) = Named(n, from, from + what.length, "w", "drawing")

    /** The examples of the server's and the web's own tests: what they draw, the app draws, under the same title and in the same places. */
    @Test
    fun `the shared examples come out as on the web`() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "apps/server/test/fixtures/phone/drawn.json") }.firstOrNull { it.isFile }
        assumeTrue("they come with the server's part", file != null)
        val all = Json.parseToJsonElement(file!!.readText()).jsonObject
        fun JsonObject.say(name: String) = getValue(name).jsonPrimitive.contentOrNull
        for (one in all.getValue("blocks").jsonArray.map { it.jsonObject }) {
            val drawn = drawnOf(one.say("language").orEmpty(), one.say("code")!!)?.takeUnless(::isTooMuch)
            assertEquals(one.say("code"), one.say("kind") to one.say("title"), drawn?.kind?.name?.lowercase() to drawn?.title)
            assertEquals(one.say("code"), one["needsFiles"]?.jsonPrimitive?.contentOrNull == "true", drawn?.kind == DrawnKind.PAGE && needsFiles(drawn.text))
        }
        for (one in all.getValue("texts").jsonArray.map { it.jsonObject }) {
            val named = one.getValue("drawn").jsonArray.mapIndexed { n, it -> it.jsonObject.run { Named(n, getValue("from").jsonPrimitive.int, getValue("to").jsonPrimitive.int, say("words")!!, say("kind")!!) } }
            val blocks = blocksOf(one.say("text")!!, Budget(), Draws.NOW, named)
            fun pictures(block: Block): List<Int> = when (block) {
                is Block.Picture -> listOf(block.named.n)
                is Block.Quote -> block.blocks.flatMap(::pictures)
                else -> emptyList()
            }
            assertEquals(one.say("text"), named.map { it.n }, blocks.flatMap(::pictures))
        }
    }

    @Test
    fun `a picture that the reply names stands under the words it was named in`() {
        val text = "Here ![a](a.svg) it is.\n\n![b](b.png)\n\n- one ![c](c.html)\n- two"
        val all = listOf(named(0, text, "![a](a.svg)"), named(1, text, "![b](b.png)"), named(2, text, "![c](c.html)"))
        assertEquals(listOf("Here  it is.", "named 0", "named 1", "- one", "named 2", "- two"), shown(text, named = all))
        // Places of another text: nothing is taken out, and nothing is lost.
        for (wrong in listOf(listOf(Named(0, 3, 9, "", "")), listOf(Named(0, 5, 999, "", "")), listOf(all[1], all[0]), listOf(Named(0, 5, 5, "", "")), listOf(Named(0, -1, 5, "", ""))))
            assertEquals(shown(text), shown(text, named = wrong))
    }

    private val pieces = listOf("\n", "\n", "\n\n", "```", "```html\n", "```mermaid\n", "~~~svg\n", "<html>", "<svg>", "</svg>", "pie", "a", "b1", "> ", "- ", "  ", "| a | b |\n|-|-|\n", "<p>", "# ", "\t", "\r\n", "*")

    @Test
    fun `whatever is drawn, no letter is lost and every named picture is there once, in order`() = forAll(20_000) { random ->
        val words = List(random.nextInt(30)) { random.one(pieces) }
        val text = StringBuilder()
        val named = mutableListOf<Named>()
        for (one in words) {
            text.append(one)
            if (random.nextInt(8) == 0) "![9](9\n9)".let { named += Named(named.size, text.length, text.length + it.length, "", "picture"); text.append(it) }
        }
        val found = blocksOf(text.toString(), Budget(), if (random.nextBoolean()) Draws.NOW else Draws.LATER, named)
        fun letters(block: Block): String = when (block) {
            is Block.Drawing -> block.drawn.text
            is Block.Code -> block.language + block.text
            is Block.Paragraph -> block.text.text
            is Block.Heading -> block.text.text
            is Block.Item -> block.text.text
            is Block.Quote -> block.blocks.joinToString("", transform = ::letters)
            is Block.Table -> (block.head + block.rows.flatten()).joinToString("") { it.text }
            is Block.Rule, is Block.Picture -> ""
        }
        fun isWanted(sign: Char) = sign in "ab1"
        val all = found.joinToString("", transform = ::letters)
        assertEquals("$text", named.map { it.n }, found.filterIsInstance<Block.Picture>().map { it.named.n })
        // What stands behind the name of a language says nothing of a drawing, and "mermaid" has an "a" of its own.
        if ('|' !in text && "mermaid" !in text && Regex("(`{3}|~{3}).*[ab1]").findAll(text).none()) assertEquals("$text", words.joinToString("").filter(::isWanted), all.filter(::isWanted))
    }

    @Test
    fun `no block takes long to look at`() {
        drawnOf("svg", "<svg><g id='a'/></svg>")
        val many = 1_000_000
        for (one in listOf("<svg>" + "<!--".repeat(many / 4), "<svg " + "\"'".repeat(many / 2), "<svg>" + "<title ".repeat(many / 7), "<svg>" + "<style>".repeat(many / 7), "<svg>" + "url(#a)".repeat(many / 7) + "</svg>",
            "<html>" + "<h1>".repeat(many / 4), "<html>" + "<!-- ".repeat(many / 5), " ".repeat(many), "<!---->".repeat(many / 7), "<svg>" + "<a id='x' href='#x'>".repeat(many / 20) + "</svg>", "<svg " + " id ".repeat(many / 4) + "></svg>")) {
            val from = System.nanoTime()
            drawnKindOf("svg", one)
            drawnOf("svg", one + if (one.endsWith("</svg>")) "" else "</svg>")
            val ms = (System.nanoTime() - from) / 1_000_000
            assertTrue("${one.take(20)} took $ms ms", ms < 1_500)
        }
    }
}
