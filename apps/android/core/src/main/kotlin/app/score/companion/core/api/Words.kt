package app.score.companion.core.api

/** Signs nobody sees, and those that turn the direction of the text around, so that a name could show as another. */
private val UNSEEN = Regex("[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cn}\\p{Zl}\\p{Zp}&&[^\\n\\u200c\\u200d]]")

/** One line for a list: whatever a name or a title holds, it stays in its place. */
fun lineOf(text: String, longest: Int = 200): String {
    // Far enough to find `longest` signs, and no more work than that for a text of megabytes.
    val clean = text.take(longest * 4).replace(UNSEEN, " ").replace(Regex("\\s+"), " ").trim()
    return short(clean, longest)
}

/** Several lines, as they were written. */
fun textOf(text: String, longest: Int = 4_000): String =
    short(text.take(longest * 2).replace("\r\n", "\n").replace('\t', ' ').replace(UNSEEN, "").trim(), longest)

/** All of it, as somebody else wrote it, without what nobody sees. */
fun withoutHidden(text: String): String = text.replace("\r\n", "\n").replace('\r', '\n').replace('\u2028', '\n').replace('\u2029', '\n').replace('\t', ' ').replace(UNSEEN, "").trim()

private fun short(text: String, longest: Int): String {
    if (text.length <= longest) return text
    val end = if (text[longest - 2].isHighSurrogate()) longest - 2 else longest - 1
    return text.take(end).trimEnd() + "…"
}
