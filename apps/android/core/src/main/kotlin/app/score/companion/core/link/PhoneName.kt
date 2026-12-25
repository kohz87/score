package app.score.companion.core.link

private const val LONGEST_NAME = 60
private val UNSEEN = Regex("[\\p{C}\\p{Zl}\\p{Zp}]+")

/** The name Score shows on its card, by the rules of `PhoneNameSchema`. */
fun phoneName(model: String): String {
    val clean = model.replace(UNSEEN, " ").trim()
    // Not in the middle of a sign that takes two places.
    val end = if (clean.length > LONGEST_NAME && clean[LONGEST_NAME - 1].isHighSurrogate()) LONGEST_NAME - 1 else LONGEST_NAME
    return clean.take(end).trim().ifEmpty { "Android phone" }
}
