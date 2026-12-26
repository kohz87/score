package app.score.companion.model

import app.score.companion.core.api.textOf
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException

/** A file that is read as text, line by line. Neither lines nor a trouble: it is on its way. */
class Paper(val file: FileAt, val lines: List<String>? = null, val isCut: Boolean = false, val trouble: String? = null)

private val TEXTS = setOf(
    "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "html", "htm", "xml", "svg", "log", "yaml", "yml", "toml", "ini", "css", "js", "mjs", "ts", "tsx",
    "jsx", "kt", "java", "py", "rb", "go", "rs", "c", "h", "cpp", "sh", "sql", "diff", "patch",
)
private const val MOST_LINES = 5_000
private const val LONGEST_LINE = 4_000

/** By its name; whether it is text its bytes say. */
fun isText(name: String): Boolean = name.substringAfterLast('.', "").lowercase() in TEXTS

fun paperOf(file: FileAt, bytes: ByteArray): Paper {
    val text = try {
        Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString().removePrefix("\uFEFF")
    } catch (_: CharacterCodingException) {
        return Paper(file, trouble = "This isn’t text that this phone can show. Save it instead.")
    }
    val all = text.lineSequence().take(MOST_LINES + 1).toList()
    // Without signs that hide or turn round what stands there.
    val lines = all.take(MOST_LINES).map { textOf(it.replace("\t", "    "), LONGEST_LINE) }
    return Paper(file, lines, all.size > MOST_LINES || all.any { it.length > LONGEST_LINE })
}
