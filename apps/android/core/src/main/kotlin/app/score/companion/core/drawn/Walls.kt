package app.score.companion.core.drawn

import app.score.companion.core.words.isWhite
import java.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive

/** An answer that the app gives its own drawing view: nothing of it comes from a network. */
class Served(val head: Map<String, String>, val body: String)

/** What a diagram stands on, as `#rrggbb`, and which of Mermaid's two looks goes with it. */
class Inks(val isDark: Boolean, val ground: String)

/**
 * What stands around a page of an agent. It is the page that Score's own server puts around it, word for word and with the same head
 * (`walls.json`, made by `door/make-walls.mjs`): an origin of its own, no address allowed, no WebRTC, no frames, no forms, no windows. What only a
 * phone needs comes behind Score's guard and before the first sign of the page (`drawn/phone.js`).
 */
object Walls {
    @Serializable
    internal class Around(val head: Map<String, String>, val before: String, val after: String) {
        fun hold(page: String) = Served(head, before + attribute(page) + after)
    }

    @Serializable
    internal class All(val sources: Map<String, String>, val page: Around, val still: Around)

    internal val all: All by lazy { Json.decodeFromString(read("walls.json")) }
    private val phone by lazy { read("drawn/phone.js") }
    private val maker by lazy { read("drawn/maker.js") }
    private fun read(name: String) = checkNotNull(Walls::class.java.getResourceAsStream("/$name")) { name }.use { it.readBytes().decodeToString() }

    /** A page with its scripts, which reach nothing. A shadow root that the text itself opens would have none of the phone's rules (`phone.js`). */
    fun page(text: String): Served = all.page.hold("<script>$phone</script>" + quiet(text).replace("shadowrootmode", "data-shadow", ignoreCase = true))

    /** An SVG as a picture: no script runs in this page at all, and none in a picture anywhere. */
    fun drawing(svg: String, title: String, ground: String = "#fff"): Served = all.still.hold(
        "<style>html,body{margin:0;height:100%;background:$ground}body{box-sizing:border-box;padding:12px}img{display:block;width:100%;height:100%;object-fit:contain}</style>" +
            "<img alt=\"${attribute(title)}\" src=\"data:image/svg+xml;base64,${Base64.getEncoder().encodeToString(asPicture(svg).toByteArray())}\">",
    )

    /** Mermaid itself and the words of one diagram. It makes an SVG of them and says so when it is asked; that is then drawn as any other SVG. */
    fun maker(mermaid: String, text: String, inks: Inks): Served = all.page.hold(
        "<style>html{background:${inks.ground}}</style><body><script>$phone</script><script>${inScript(mermaid)}</script><script>" +
            maker.filled("'THE-LOOK'", if (inks.isDark) "'dark'" else "'default'").filled("'THE-TEXT'", inScript(JsonPrimitive(text).toString())) + "</script>",
    )

    private fun String.filled(hole: String, by: String): String = split(hole).also { check(it.size == 2) { hole } }.joinToString(by)

    /** Nothing in a script's text may end the script, or begin a comment of the page. */
    private fun inScript(text: String) = text.replace("</script", "<\\/script", ignoreCase = true).replace("<!--", "<\\!--")

    internal fun attribute(text: String) = text.replace("&", "&amp;").replace("\"", "&quot;")

    // As `quiet` in page-guard.ts has it; the vectors of the server show that both make the same. By hand: a page may have a hundred thousand tags, and
    // an older Android copies the whole page for each that a `Regex` finds.
    internal fun quiet(page: String): String {
        val all = StringBuilder(page.length)
        var at = 0
        while (true) {
            val from = page.indexOf('<', at) + 1
            if (from == 0) return all.append(page, at, page.length).toString().replace("<!ENTITY", "<!entity-", ignoreCase = true)
            all.append(page, at, from)
            at = from
            val word = if (page.startsWith("/", from)) from + 1 else from
            var end = word
            while (end < page.length && page[end] !in "<>/" && !isWhite(page[end])) end++
            if (end == page.length || page[end] == '<') continue
            // `<svg:link>` is one too.
            val name = page.substring(word, end).substringAfter(':')
            val other = when (name.lowercase()) {
                "link" -> "meta"
                "iframe", "frame", "fencedframe", "portal" -> "object"
                else -> continue
            }
            all.append(page, from, end - name.length).append(other)
            at = end
        }
    }
}
