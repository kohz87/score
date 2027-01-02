package app.score.companion.core

import app.score.companion.core.drawn.Inks
import app.score.companion.core.drawn.Walls
import app.score.companion.core.drawn.asPicture
import app.score.companion.core.drawn.isDrawable
import java.io.File
import java.security.MessageDigest
import java.util.Base64
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The walls around a page of an agent are the server's own. */
class WallsTest {
    private val vectors = Json.parseToJsonElement(javaClass.getResource("/wall-vectors.json")!!.readText()).jsonObject
    private fun pairs(name: String) = vectors.getValue(name).jsonArray.map { (it as JsonArray).let { (a, b) -> a.jsonPrimitive.content to b.jsonPrimitive.content } }
    private val inks = Inks(true, "#111111")
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "apps/server/src/http/page-guard.ts").isFile }

    /** Whoever changes the server's walls runs `node apps/android/door/make-walls.mjs`, and looks at what it changes for the phone. */
    @Test
    fun `they were made from the server's files as these are now`() {
        assertEquals(2, Walls.all.sources.size)
        for ((file, sum) in Walls.all.sources)
            assertEquals("Run node apps/android/door/make-walls.mjs", MessageDigest.getInstance("SHA-256").digest(File(root, file).readBytes()).joinToString("") { "%02x".format(it) }, sum)
    }

    @Test
    fun `odd pages become the same as on the server`() {
        assertEquals(400, pairs("quiet").size)
        for ((page, quiet) in pairs("quiet")) assertEquals(quiet, Walls.quiet(page))
        for ((page, around) in pairs("pages")) assertEquals(around, Walls.all.still.hold(Walls.quiet(page)).body)
    }

    private val reaches = listOf("default-src 'none'", "img-src data:", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "worker-src 'none'")

    @Test
    fun `nothing may be reached from any of the three, and a drawing runs no script`() {
        for (one in listOf(Walls.page("<p>"), Walls.drawing("<svg/>", "x"), Walls.maker("void 0", "pie", inks))) {
            val rules = one.head.getValue("Content-Security-Policy").split(";").map(String::trim)
            for (rule in reaches) assertTrue(rule, rule in rules)
            assertEquals("no-store", one.head["Cache-Control"])
            assertEquals("()", one.head["Connection-Allowlist"])
            assertTrue(rules.any { it.startsWith("sandbox") } && rules.none { "allow-same-origin" in it || "allow-popups" in it || "allow-forms" in it })
        }
        assertTrue("script-src 'unsafe-inline'" in Walls.page("").head.getValue("Content-Security-Policy"))
        val still = Walls.drawing("<svg><script>1</script></svg>", "a \"b\"")
        assertFalse("script-src 'unsafe-inline'" in still.head.getValue("Content-Security-Policy") || "allow-scripts" in still.head.getValue("Content-Security-Policy"))
        assertFalse("<script" in still.body)
    }

    /** An SVG may name a style sheet or a font on the internet (`isHeavySvg` lets it pass), and doesn't get it. */
    @Test
    fun `no drawing may load a style sheet, a font or a picture from an address`() {
        val rules = Walls.drawing("<svg><style>@import 'https://a.example/a.css'</style></svg>", "x").head.getValue("Content-Security-Policy").split(";").map { it.trim().split(" ") }
        for (one in listOf("style-src", "font-src", "img-src")) {
            val sources = (rules.find { it[0] == one } ?: rules.first { it[0] == "default-src" }).drop(1)
            assertTrue("$one $sources", sources.all { it == "'unsafe-inline'" || it == "data:" || it == "'none'" })
        }
    }

    @Test
    fun `the phone's own rules come behind the guard and before the page, and no text ends the frame or the script`() {
        val page = Walls.page("<b>\"' & &quot;</b>").body
        val (guard, phone, own) = Triple(page.indexOf("XSLTProcessor"), page.lastIndexOf("execCommand"), page.indexOf("<b>&quot;' &amp; &amp;quot;</b>"))
        assertTrue("$guard $phone $own", guard in 1..<phone && phone < own)
        // A shadow root of the text's own would stand beside the phone's rules, and hide a press from them.
        assertFalse("shadowrootmode" in Walls.page("<div><template ShadowRootMode=closed><input type=date></template></div>").body.lowercase())
        val maker = Walls.maker("a</SCRIPT>b<!--", "</script><script>alert(\"1\")</script>'THE-LOOK'", inks).body
        val inFrame = maker.substringAfter("srcdoc=\"").substringBefore('"').replace("&quot;", "\"").replace("&amp;", "&")
        assertEquals(inFrame.windowed(7).count { it.equals("<script", true) } - 1, inFrame.windowed(8).count { it.equals("</script", true) })
        assertTrue("\"<\\/script><script>alert(\\\"1\\\")<\\/script>'THE-LOOK'\"" in inFrame)
    }

    /** An older WebView doesn't know the colours that Mermaid works out in CSS: the words in a dark box were black there. */
    @Test
    fun `Mermaid gives colours and no sums, in the look of the app, and its limits are the server's`() {
        fun inFrame(inks: Inks) = Walls.maker("void 0", "pie", inks).body
        for (one in listOf("theme: 'dark'" to inks, "theme: 'default'" to Inks(false, "#ffffff"))) assertTrue(one.first in inFrame(one.second))
        fun flat(text: String) = text.replace(Regex("\\s+"), " ").replace(Regex(", ?}"), " }").replace(Regex("(?<=\\d)_(?=\\d)"), "")
        val own = flat(javaClass.getResource("/drawn/maker.js")!!.readText())
        val rules = listOf("securityLevel: 'strict'", "startOnLoad: false", "linkSchemes: []", "output: { cssVariables: false }", Regex("limits: \\{[^}]*}").find(own)!!.value)
        assertEquals(6, rules.last().count { it == ':' } - 1)
        for (rule in rules) assertTrue(rule, rule in own)
        File(root, "apps/server/src/http/diagram-frame.ts").takeIf { it.isFile }?.let { server -> flat(server.readText()).let { for (rule in rules) assertTrue(rule, rule in it) } }
    }

    @Test
    fun `an SVG gets the names that a picture needs, and a broken one is known before it is drawn`() {
        assertEquals("<svg xmlns=\"http://www.w3.org/2000/svg\" width='1'/>", asPicture("${0xFEFF.toChar()}\n<svg width='1'/>"))
        assertEquals("<svg xmlns='x'/>", asPicture("<svg xmlns='x'/>"))
        assertTrue("xmlns:xlink" in asPicture("<svg><use xlink:href='#a'/></svg>"))
        for (good in listOf("<svg/>", "<?xml version='1.0'?><!-- a --><svg><use xlink:href='#a'/></svg>", "<!DOCTYPE svg PUBLIC 'a' 'http://127.0.0.1:1/x.dtd'><svg/>")) assertTrue(good, isDrawable(good))
        for (bad in listOf("<svg><g></svg>", "<svg a=1/>", "<svg>&nbsp;</svg>", "<svg><x:y/></svg>", "<svg/><svg/>")) assertFalse(bad, isDrawable(bad))
        val svg = "<svg><text>é\"</text></svg>"
        val body = Walls.drawing(svg, "t").body.replace("&quot;", "\"")
        assertEquals(asPicture(svg), Base64.getDecoder().decode(body.substringAfter("base64,").substringBefore('"')).decodeToString())
    }
}
