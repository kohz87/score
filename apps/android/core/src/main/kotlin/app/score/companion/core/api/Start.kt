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
    class Before(val key: String, val id: String = "", val state: String = "open")

    @Transient
    private val time: Instant? = at?.let(::instant)

    @Transient
    private val wasDue: Instant? = late?.let(::instant)

    /** On its card, in the time of this phone; null: nothing holds it. The words of Score's own page (`start-words.ts`). */
    fun words(now: LocalDateTime, zone: ZoneId): String? {
        val time = time?.let { timeWords(it, now, zone) }
        val keys = after.ifEmpty { null }?.let { "After ${keyList(it.map(Before::key))}" }?.let { if (rule == "ended") it + (if (after.size == 1) " ends" else " end") else it }
        val held = if (keys != null && time != null) "$keys, not before ${inSentence(time)}" else keys ?: time
        return if (wanted) held else listOfNotNull("You start it", held).joinToString(". ")
    }

    /** Its own time, while that is still to come. */
    val due: Instant? get() = time

    /** A task it waits for that doesn't go on by itself, and what the person can do: the words of Score's own page (`heldUp`). */
    fun heldUp(): String? {
        fun of(state: String) = after.find { it.state == state }?.let { lineOf(it.key, 20) }
        of("stuck")?.let { return "$it needs you before this can start." }
        of("look")?.let { return "$it waits for you to look at it first." }
        return of("idle")?.let { "Nobody has started $it yet." }
    }

    /** Its time passed while Score couldn't start it, and the person is asked. */
    fun lateWords(now: LocalDateTime, zone: ZoneId): String? =
        wasDue?.let { "It was due ${inSentence(timeWords(it, now, zone))}. Score couldn’t start it then." }
}

/** "T-12", "T-12 and T-14", "T-12, T-14 and 3 more". */
internal fun keyList(keys: List<String>): String {
    val all = keys.take(2).map { lineOf(it, 20) }
    return if (keys.size < 3) all.joinToString(" and ") else "${all.joinToString(", ")} and ${keys.size - 2} more"
}

/** Work that a task gave out and waits for, and what holds that: decision 230. */
@Serializable
class GaveOut(val key: String, val at: String? = null, val after: List<String> = emptyList(), val asks: Boolean = false, val paused: Boolean = false) {
    @Transient
    private val due: Instant? = at?.let(::instant)

    internal fun words(now: LocalDateTime, zone: ZoneId): String {
        val name = lineOf(key, 20)
        if (asks) return "$name, which needs you"
        if (paused) return "$name, which is paused"
        val time = due?.takeIf { it > now.atZone(zone).toInstant() }?.let { inSentence(timeWords(it, now, zone)) }
        if (after.isNotEmpty()) return "$name, which starts after ${keyList(after)}" + if (time == null) "" else ", not before $time"
        return if (time == null) name else "$name, which starts $time"
    }
}

/** "Waits for T-12, which starts tomorrow 9:00." Null: it waits for none. The words of Score's own page (`gaveOutWords`). */
fun gaveOutWords(all: List<GaveOut>, now: LocalDateTime, zone: ZoneId): String? {
    if (all.isEmpty()) return null
    val more = if (all.size > 2) ", and ${all.size - 2} more" else ""
    return "Waits for ${all.take(2).joinToString(", and for ") { it.words(now, zone) }}$more."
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

internal fun inSentence(words: String): String =
    if (words.startsWith("Today") || words.startsWith("Tomorrow") || words.startsWith("Yesterday")) words.replaceFirstChar(Char::lowercase) else words
