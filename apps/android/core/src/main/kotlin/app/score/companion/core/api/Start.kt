package app.score.companion.core.api

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

/** When a task begins that hasn't begun: decision 229. */
@Serializable
class Start(val wanted: Boolean, val at: String? = null, val rule: String = "done", val after: List<Before> = emptyList(), val late: String? = null) {
    /** A task it waits for. */
    @Serializable
    class Before(val key: String)

    @Transient
    private val due: Instant? = at?.let(::instant)

    @Transient
    private val wasDue: Instant? = late?.let(::instant)

    /** On its card, in the time of this phone; null: nothing holds it. The words of Score's own page (`start-words.ts`). */
    fun words(now: LocalDateTime, zone: ZoneId): String? {
        val time = due?.let { timeWords(it, now, zone) }
        val first = after.take(if (after.size > 2) 2 else 1).joinToString(", ") { lineOf(it.key, 20) }
        val keys = when (after.size) {
            0 -> null
            1 -> "After $first"
            2 -> "After $first and ${lineOf(after[1].key, 20)}"
            else -> "After $first and ${after.size - 2} more"
        }?.let { if (rule == "ended") it + (if (after.size == 1) " ends" else " end") else it }
        val held = if (keys != null && time != null) "$keys, not before ${inSentence(time)}" else keys ?: time
        return if (wanted) held else listOfNotNull("You start it", held).joinToString(". ")
    }

    /** Its time passed while Score couldn't start it, and the person is asked. */
    fun lateWords(now: LocalDateTime, zone: ZoneId): String? =
        wasDue?.let { "It was due ${inSentence(timeWords(it, now, zone))}. Score couldn’t start it then." }
}

private val DAYS = DateTimeFormatter.ofPattern("EEEE", Locale.ENGLISH)
private val DATE = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
private val CLOCK = DateTimeFormatter.ofPattern("H:mm", Locale.ENGLISH)

/** "Today 17:00", "Tomorrow 9:00", "Monday 9:00", "5 Jan 9:00", "5 Jan 2028, 9:00". */
fun timeWords(at: Instant, now: LocalDateTime, zone: ZoneId): String {
    val then = at.atZone(zone).toLocalDateTime()
    val day: LocalDate = then.toLocalDate()
    val clock = CLOCK.format(then)
    return when (ChronoUnit.DAYS.between(now.toLocalDate(), day)) {
        0L -> "Today $clock"
        1L -> "Tomorrow $clock"
        -1L -> "Yesterday $clock"
        in 2L..6L -> "${DAYS.format(day)} $clock"
        // The next months need no year; anything else could be read as this year's.
        in 7L..199L -> "${DATE.format(day)} $clock"
        else -> "${DATE.format(day)} ${day.year}, $clock"
    }
}

private fun inSentence(words: String): String =
    if (words.startsWith("Today") || words.startsWith("Tomorrow") || words.startsWith("Yesterday")) words.replaceFirstChar(Char::lowercase) else words
