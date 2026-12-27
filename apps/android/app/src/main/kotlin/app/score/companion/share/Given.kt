package app.score.companion.share

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import app.score.companion.files.FOR_NOTE
import app.score.companion.files.file
import app.score.companion.files.firstOf
import app.score.companion.files.nameOf
import app.score.companion.files.photo
import app.score.companion.model.Content
import app.score.companion.model.Handed
import app.score.companion.model.MOST_FILES
import app.score.companion.model.NotTaken
import app.score.companion.model.Picked
import java.io.BufferedInputStream
import java.io.IOException
import java.lang.ref.Reference

// What another app hands over is data of a stranger: every part of it may be missing, wrong, far too much, or made to look like something else.

/** Null: nothing that can be read. */
fun Context.given(intent: Intent?): Handed? = try {
    if (intent?.action !in setOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) null
    else {
        fun words(name: String) = checkNotNull(intent).all(name).filterIsInstance<CharSequence>().take(MOST_WORDS).map { it.take(LONGEST).toString() }
        // One more than a message takes, so that the person hears of the others.
        val files = checkNotNull(intent).all(Intent.EXTRA_STREAM).filterIsInstance<Uri>().distinct().take(MOST_FILES + 1)
        Handed((words(Intent.EXTRA_SUBJECT) + words(Intent.EXTRA_TITLE)).firstOrNull(), words(Intent.EXTRA_TEXT), files.map { shared(it, intent.type) })
    }
} catch (_: RuntimeException) {
    // The bundle of an app may hold things that this one can't even take apart.
    null
}

@Suppress("DEPRECATION") // The newer ways say which class it has to be, and a stranger's bundle may hold any.
private fun Intent.all(name: String): List<Any?> = when (val value = extras?.get(name)) {
    null -> emptyList()
    is List<*> -> value
    is Array<*> -> value.toList()
    else -> listOf(value)
}

private const val MOST_WORDS = 100
/** More than that isn't even looked at; what doesn't fit beside a message goes as a file. */
private const val LONGEST = 2_000_000

/** Only what another app holds and lets this one read. A path, or an address of this app's own, would hand over what is in here. */
internal fun Context.isOfOthers(uri: Uri): Boolean {
    if (uri.scheme != ContentResolver.SCHEME_CONTENT) return false
    // Android itself takes what stands before the last @ as the number of a user.
    val authority = uri.authority?.substringAfterLast('@')?.ifEmpty { null } ?: return false
    return !authority.startsWith(packageName, ignoreCase = true) && packageManager.resolveContentProvider(authority, 0)?.packageName != packageName
}

/** From the keyboard or the clipboard, for a note. Android lets this app read it as long as `held` lives. */
fun Context.pasted(uri: Uri, held: Any): Picked {
    if (!isOfOthers(uri)) return Picked("Photo") { throw IOException("Not of another app") }
    val picked = contentResolver.photo(uri, 1, FOR_NOTE)
    return Picked(picked.name) { try { picked.open() } finally { Reference.reachabilityFence(held) } }
}

/** A picture is painted anew; of the rest only what Score takes, by its first bytes and its name. Nothing is opened. */
private fun Context.shared(uri: Uri, said: String?): Picked {
    if (!isOfOthers(uri)) return Picked("file") { throw IOException("Not of another app") }
    val picked = contentResolver.file(uri)
    return Picked(picked.name) {
        val content = picked.open()
        if (content.isPicture) return@Picked content
        val from = BufferedInputStream(content.from)
        try {
            from.mark(FIRST)
            val first = firstOf(from)
            from.reset()
            val type = try { contentResolver.getType(uri) } catch (_: RuntimeException) { null } ?: said
            Content(takenAs(content.name, first, type.orEmpty()) ?: throw NotTaken(), false, from)
        } catch (e: Exception) {
            from.close()
            throw e
        }
    }
}

private const val FIRST = 16
private val TEXTS = setOf("txt", "md", "markdown", "csv", "tsv", "json", "html", "htm", "log")

/** Under which name Score gets it. Null: a kind that it doesn't take. */
internal fun takenAs(name: String, first: ByteArray, type: String): String? {
    val end = name.substringAfterLast('.', "").lowercase()
    val start = first.toString(Charsets.ISO_8859_1)
    return when {
        start.startsWith("%PDF-") -> if (end == "pdf") name else nameOf("$name.pdf")
        start.startsWith("PK\u0003\u0004") -> name.takeIf { end == "docx" || end == "xlsx" }
        first.any { it.toInt() == 0 } -> null
        end in TEXTS -> name
        type.startsWith("text/", ignoreCase = true) || type.equals("application/json", ignoreCase = true) -> nameOf("$name.txt")
        else -> null
    }
}
