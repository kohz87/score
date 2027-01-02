package app.score.companion.core.api

/**
 * Signs nobody sees, and those that turn the direction of the text around, so that a name could show as another. Not the line's end; and Persian words need
 * U+200C, some signs U+200D. `isNew`: also those that this phone's Android doesn't know yet.
 */
private fun isUnseen(code: Int, isNew: Boolean): Boolean = if (code < 0x7f) code < 32 && code != 10 else code != 0x200c && code != 0x200d && when (Character.getType(code).toByte()) {
    Character.CONTROL, Character.FORMAT, Character.PRIVATE_USE, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> true
    Character.UNASSIGNED -> isNew
    else -> false
}

/** By hand: a text of megabytes may be full of them, and an older Android copies the whole text for each that a `Regex` finds. */
fun withoutUnseen(text: String, by: String = "", isNew: Boolean = true): String {
    val all = StringBuilder(text.length)
    var at = 0
    while (at < text.length) {
        val code = text.codePointAt(at)
        if (isUnseen(code, isNew)) all.append(by) else all.appendCodePoint(code)
        at += Character.charCount(code)
    }
    return all.toString()
}

/** One line for a list: whatever a name or a title holds, it stays in its place. */
fun lineOf(text: String, longest: Int = 200): String {
    // Far enough to find `longest` signs, and no more work than that for a text of megabytes.
    val clean = withoutUnseen(text.take(longest * 4), " ").replace(Regex("\\s+"), " ").trim()
    return short(clean, longest)
}

/** Several lines, as they were written. */
fun textOf(text: String, longest: Int = 4_000): String =
    short(withoutUnseen(text.take(longest * 2).replace("\r\n", "\n").replace('\t', ' ')).trim(), longest)

/** All of it, as somebody else wrote it, without what nobody sees. */
fun withoutHidden(text: String): String = withoutUnseen(text.replace("\r\n", "\n").replace('\r', '\n').replace('\u2028', '\n').replace('\u2029', '\n').replace('\t', ' ')).trim()

private fun short(text: String, longest: Int): String {
    if (text.length <= longest) return text
    val end = if (text[longest - 2].isHighSurrogate()) longest - 2 else longest - 1
    return text.take(end).trimEnd() + "…"
}
