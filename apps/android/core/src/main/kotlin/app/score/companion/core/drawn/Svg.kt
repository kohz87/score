package app.score.companion.core.drawn

import java.io.IOException
import java.io.StringReader
import javax.xml.parsers.ParserConfigurationException
import javax.xml.parsers.SAXParserFactory
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.SAXParseException
import org.xml.sax.helpers.DefaultHandler

private val FIRST_TAG = Regex("<svg(?=[\\s>])[^>]*", RegexOption.IGNORE_CASE)
private val OWN_SPACE = Regex("\\sxmlns\\s*=")
private val LINK_SPACE = Regex("\\sxmlns:xlink\\s*=")
private const val TAG = "<svg".length

/** In a page an SVG needs no name of its language; as a picture it is nothing without it, and agents often leave it out. */
internal fun asPicture(svg: String): String {
    val text = svg.removePrefix(0xFEFF.toChar().toString()).trim()
    val first = FIRST_TAG.find(text) ?: return text
    val own = if (OWN_SPACE in first.value) "" else " xmlns=\"http://www.w3.org/2000/svg\""
    val links = if (LINK_SPACE in first.value || "xlink:" !in text) "" else " xmlns:xlink=\"http://www.w3.org/1999/xlink\""
    return StringBuilder(text).insert(first.range.first + TAG, own + links).toString()
}

/** False: no browser can draw it as a picture, for it has a mistake. One that brings rules of its own isn't looked into here. */
fun isDrawable(svg: String): Boolean {
    val text = asPicture(svg)
    if (text.contains("<!DOCTYPE", ignoreCase = true) || text.contains("<!ENTITY", ignoreCase = true)) return true
    return try {
        SAXParserFactory.newInstance().apply { isNamespaceAware = true }.newSAXParser().parse(InputSource(StringReader(text)), object : DefaultHandler() {
            override fun resolveEntity(publicId: String?, systemId: String?) = InputSource(StringReader(""))
            override fun fatalError(e: SAXParseException) = throw e
        })
        true
    } catch (_: SAXException) {
        false
    } catch (_: IOException) {
        false
    } catch (_: ParserConfigurationException) {
        true
    }
}
