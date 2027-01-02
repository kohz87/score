package app.score.companion.core

import app.score.companion.core.words.DrawnKind
import app.score.companion.core.words.drawnOf
import app.score.companion.core.words.isTooMuch
import kotlin.system.measureTimeMillis
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which SVGs are more than a page can hold. The rule is the web's too (`heavySvg`), and the examples are one file for both, among the server's fixtures. */
class HeavyTest {
    private val own = checkNotNull(javaClass.getResource("/heavy-svg.json")).readText()
    private fun isHeavy(svg: String) = drawnOf("svg", svg)?.let(::isTooMuch) ?: true
    private fun svg(inside: String) = "<svg>$inside</svg>"

    @Test
    fun `the shared examples come out as on the web`() {
        val wrong = Json.parseToJsonElement(own).jsonArray.map { it.jsonObject }.filter { isHeavy(it.getValue("svg").jsonPrimitive.content) != it.getValue("heavy").jsonPrimitive.boolean }
        assertEquals(emptyList<String>(), wrong.map { it.getValue("name").jsonPrimitive.content })
    }

    @Test
    fun `only the brackets of url have to be plain, and only what may hold a drawing is heavy`() {
        val gradient = "<linearGradient id='g'/>"
        for (inside in listOf(
            "<path style='width:5%;fill:url( \"#g\" )'/>", "<style>a::after{content:'\\201C 5%'}b{fill:url(#g)}</style>", "<path id='a' fill='url(#nowhere)'/>",
            "<a href='/?a=1&amp;b=%20'/>", "<image href='data:image/webp;base64,AA%2B&#10;'/>", "<path aria-label='data: 5% of url, and data: 7'/>", "<style>@font-face{src:url(data:application/x-font-ttf;base64,AA)}</style>",
            "<path id='g'/>", "<path id='Rent 58%'/><path id='R&amp;D'/>", "<style>@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600&amp;display=swap');b{fill:url(#g)}</style>",
            "<style><![CDATA[@import \"HTTPS://a.example/a.css?a&b=5%\";]]></style>", "<image href='https://a.example/a.png?a=1&amp;b=%20'/>",
        )) assertEquals(inside, false, isHeavy(svg(gradient + inside)))
        for (inside in listOf(
            "<path id='a%20b' fill='url(#g)'/>", "<path id='a\\b'/><use href='#g'/>", "<path id='a&amp;b'><animate attributeName='x'/></path>", "<image href='x.png?a&amp;b'/>", "<path fill='url(&quot;#g&quot;)'/>", "<path fill='url(#g%20)'/>", "<path style='fill:\\75rl(#g)'/>",
            "<image href='data:text/xml,x'/>", "<foreignObject><img src='data:image/svg+xml,x'/></foreignObject>", "<foreignObject><img srcset='a.png 1x, DATA: image/svg+xml,x 2x'/></foreignObject>", "<use><set to='#g%20'/></use>", "<style>@\\69mport 'a.css'</style>", "<path id='g' fill='url(#g)'/>", "<path id='g'/><use><set to='#g'/></use>", "<style>@import 'https://a.example/a.css';@import url(data:text/css,a)</style>", "<path fill='URL(  &#35;g)'/>",
        )) assertEquals(inside, true, isHeavy(svg(gradient + inside)))
    }

    /** Against a slow count that lays out every shape one by one. */
    @Test
    fun `what it comes to is never less than what a browser draws`() = forAll(2_000) { random ->
        class Piece(val name: String, val shapes: Int, val uses: List<Int>, val isMark: Boolean)
        val pieces = (0 until 5).map { n -> Piece("p$n", random.nextInt(1, 40), List(if (n == 0) 0 else random.nextInt(0, 30)) { random.nextInt(n) }, random.nextBoolean()) }
        val corners = random.nextInt(2, 6)
        fun drawn(n: Int): Long = pieces[n].run { shapes + uses.sumOf { drawn(it) * if (pieces[it].isMark) corners else 1 } }
        val path = "d='M0 0" + "h1".repeat(corners - 1) + "'"
        val text = pieces.joinToString("") { piece ->
            val kind = if (piece.isMark) "marker" else "pattern"
            val inside = "<path/>".repeat(piece.shapes) + piece.uses.joinToString("") { if (pieces[it].isMark) "<g marker-mid='url(#p$it)'><path $path/></g>" else "<path fill='url(#p$it)'/>" }
            "<$kind id='${piece.name}'>$inside</$kind>"
        }
        if (drawn(4) * (if (pieces[4].isMark) corners else 1) > 200_000) assertTrue(isHeavy(svg(text + if (pieces[4].isMark) "<path marker-mid='url(#p4)' $path/>" else "<path fill='url(#p4)'/>")))
    }

    @Test
    fun `a megabyte made to be slow is weighed in a moment`() {
        fun full(part: String, before: String = "", after: String = "") = svg(before + part.repeat((1_000_000 - before.length - after.length) / part.length) + after)
        val all = mapOf(
            "addresses without an end" to full("url(", "<style>", "</style>"), "one address in many words" to full("url(a", "<path style='", ")'/>"), "escapes" to full("\\75", "<path style='(", "'/>"),
            "references" to full("&#1", "<path style='(", "'/>"), "brackets" to full("( ", "<style>", "</style>"), "gaps" to full(" ", "<path style='\"", "'/>"), "gaps behind an import" to full(" ", "<style>@import", "</style>"), "quotes" to full("<a b='"), "tags" to full("<"),
            "comments" to full("<!--"), "data" to full("<![CDATA["), "attributes" to full(" a=''", "<path", "/>"), "names" to full("<a id='", "", ""), "styles" to full("<style>"), "ends" to full("</a>"),
            "corners" to full("1.1", "<marker id='m'/><path marker-mid='url(#m)' d='", "'/>"), "one mark for many" to full("<path/>", "<marker id='m'/><style>a{marker:url(#m)}</style>"),
            "many names in a style" to svg((1..9_000).joinToString("") { "<g id='a$it'/>" } + "<style>" + (1..9_000).joinToString("") { "a{fill:url(#a$it)}" } + "</style>" + "<path/>".repeat(50_000)),
            "a chain" to svg((1..20_000).joinToString("") { "<g id='a$it'><use href='#a${it + 1}'/></g>" }), "one name for many" to full("<use href='#a'/>", "<g id='a'/>"),
        )
        all.values.forEach(::isHeavy)
        val slow = all.mapValues { (_, text) -> measureTimeMillis { isHeavy(text) } }.filterValues { it > 400 }
        assertEquals(emptyMap<String, Long>(), slow)
        println(all.mapValues { (_, text) -> measureTimeMillis { isHeavy(text) } })
        assertEquals(DrawnKind.DRAWING, drawnOf("svg", svg("<path d='M0 0'/>".repeat(60_000)))?.kind)
    }
}
