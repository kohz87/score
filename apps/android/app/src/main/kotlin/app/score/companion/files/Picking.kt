package app.score.companion.files

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import app.score.companion.core.api.lineOf
import app.score.companion.model.Content
import app.score.companion.model.Picked
import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer

/** What Score takes besides pictures. */
val DOCUMENTS = arrayOf(
    "application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/plain", "text/markdown", "text/csv", "text/comma-separated-values", "text/html", "application/json", "image/*",
)

/** Another app says what a file is called. It becomes a plain name: no path, nothing hidden, no more than Score takes. */
fun nameOf(said: String?): String {
    val name = lineOf(said.orEmpty().replace(Regex("[/\\\\]"), "_"), 4_000)
    if (name.isEmpty()) return "file"
    // The end says what it is, so a long name is cut before it.
    val end = name.substringAfterLast('.', "").take(10).let { if (it.isEmpty()) "" else ".$it" }
    return if (name.length <= LONGEST_NAME) name else name.take(LONGEST_NAME - end.length).trimEnd(Char::isHighSurrogate) + end
}

private const val LONGEST_NAME = 120

private fun ContentResolver.nameOf(uri: Uri): String = nameOf(
    try {
        query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (_: RuntimeException) {
        // It is another app's code that answers, and it may do anything.
        null
    },
)

/** By its first bytes, whatever it is called. Whoever adds a photo as a file gives its place away no more than with the other button. */
internal fun isPicture(first: ByteArray): Boolean {
    val text = first.toString(Charsets.ISO_8859_1)
    return text.startsWith("\u00ff\u00d8\u00ff") || text.startsWith("\u0089PNG") || text.startsWith("GIF8") || text.startsWith("BM") ||
        text.startsWith("II*\u0000") || text.startsWith("MM\u0000*") || (text.startsWith("RIFF") && text.drop(8).startsWith("WEBP")) || text.drop(4).startsWith("ftyp")
}

/** An app may hand them over one by one. */
internal fun firstOf(from: InputStream): ByteArray {
    val first = ByteArray(FIRST)
    var length = 0
    while (length < FIRST) length += from.read(first, length, FIRST - length).also { if (it < 0) return first.copyOf(length) }
    return first
}

/** As the person picked it: the file as it is, but a picture painted anew. */
fun ContentResolver.file(uri: Uri): Picked = nameOf(uri).let { name ->
    Picked(name) {
        val from = BufferedInputStream(openInputStream(uri) ?: throw IOException("Nothing there"))
        from.mark(FIRST)
        val first = firstOf(from)
        from.reset()
        if (!isPicture(first)) Content(name, false, from)
        else from.use { clean(name.substringBeforeLast('.'), cleaned(ImageDecoder.createSource(this, uri))) }
    }
}

/** A photo. Its name goes too: cameras write the time into it. */
fun ContentResolver.photo(uri: Uri, n: Int, fit: Fit = FOR_CHAT) = Picked("Photo $n") { clean("Photo $n", cleaned(ImageDecoder.createSource(this, uri), fit)) }

/** Taken in this app. It was never stored but sealed. */
fun taken(picture: Bitmap, fit: Fit = FOR_CHAT) = Picked("Photo") { clean("Photo", painted(picture, fit)) }

/** One that lies in this app already, for a note. */
fun forNote(name: String, bytes: () -> ByteArray) = Picked(name) { clean("Photo", cleaned(ImageDecoder.createSource(ByteBuffer.wrap(bytes())), FOR_NOTE)) }

private fun clean(name: String, picture: Pair<ByteArray, String>) = Content("$name.${picture.second}", true, picture.first.inputStream())
private const val FIRST = 16
