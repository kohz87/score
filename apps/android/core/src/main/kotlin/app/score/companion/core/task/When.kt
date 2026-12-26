package app.score.companion.core.task

import app.score.companion.core.api.Start
import app.score.companion.core.api.inSentence
import app.score.companion.core.api.instant
import app.score.companion.core.api.keyList
import app.score.companion.core.api.timeWords
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

// When a task starts (decision 229): the answer while it is chosen, and what Score is sent of it. The words are those of Score's own page
// (apps/web/src/bold/task-start/).

const val MOST_BEFORE = 20
private const val MOST_DAYS_AHEAD = 730L

/** What Score takes: `now`, `myself` or `wait` for a time, for other tasks, or for both. */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class When(
    @EncodeDefault val kind: String = NOW,
    val at: String? = null, val timezone: String? = null, val after: List<String>? = null, val rule: String? = null,
) {
    init { require(kind in listOf(NOW, MYSELF, WAIT)) { "when" }; at?.let(::instant) }

    /** Nobody has to press anything more for it to begin. */
    val startsAlone: Boolean get() = kind != MYSELF

    /** Its time has passed: at once then, or as soon as the tasks it waits for are done. */
    fun withoutTime(): When = if (after.isNullOrEmpty()) When(if (kind == WAIT) NOW else kind) else copy(at = null, timezone = null)

    companion object {
        const val NOW = "now"
        const val MYSELF = "myself"
        const val WAIT = "wait"
    }
}

enum class Begins(val label: String) { NOW("Now"), TIME("At a time"), AFTER("After other tasks"), MYSELF("I start it myself") }

/** While it is chosen. `both`: the other half as well, tasks beside a time or a time beside tasks. Date and time are those of this phone. */
@Serializable
data class WhenForm(
    val begins: Begins = Begins.NOW, val both: Boolean = false, val date: String = "", val time: String = "",
    val after: List<String> = emptyList(), val rule: String = "done",
) {
    val hasTime: Boolean get() = begins == Begins.TIME || (begins == Begins.AFTER && both)
    val hasTasks: Boolean get() = begins == Begins.AFTER || (begins == Begins.TIME && both)

    fun at(then: LocalDateTime) = copy(date = "${then.toLocalDate()}", time = "${then.toLocalTime().truncatedTo(ChronoUnit.MINUTES)}")
    val day: LocalDate? get() = date.ifEmpty { null }?.let(LocalDate::parse)
    val clock: LocalTime? get() = time.ifEmpty { null }?.let(LocalTime::parse)
}

sealed interface Chosen {
    data class Good(val begins: When) : Chosen
    data class Not(val problem: String) : Chosen
}

/** What the form says, or what is still missing, in words. */
fun chosenOf(form: WhenForm, now: Instant, zone: ZoneId): Chosen {
    if (form.begins == Begins.NOW) return Chosen.Good(When(When.NOW))
    if (form.begins == Begins.MYSELF) return Chosen.Good(When(When.MYSELF))
    var at: Instant? = null
    if (form.hasTime) {
        val then = LocalDateTime.of(form.day ?: return NO_TIME, form.clock ?: return NO_TIME)
        // In the night when the clocks go forward an hour isn't there; Java would take another one without a word.
        if (zone.rules.getValidOffsets(then).isEmpty()) return Chosen.Not("The clocks change then, and that time doesn’t come. Choose another.")
        at = then.atZone(zone).toInstant()
        if (at <= now) return Chosen.Not(PASSED)
        if (at > now.plus(MOST_DAYS_AHEAD, ChronoUnit.DAYS)) return Chosen.Not("That is too far ahead. Choose a time in the next two years.")
    }
    if (form.hasTasks && form.after.isEmpty()) return Chosen.Not("Choose a task it waits for.")
    val after = form.after.takeIf { form.hasTasks }
    return Chosen.Good(When(When.WAIT, at?.toString(), at?.let { zone.id }, after, form.rule.takeIf { after != null }))
}

private val NO_TIME = Chosen.Not("Choose a day and a time.")
const val PASSED = "That time has passed. Choose a later one."

/** Back into the form, for one that is changed. */
fun formOf(begins: When, zone: ZoneId): WhenForm {
    val after = begins.after.orEmpty()
    val kind = when {
        begins.kind == When.NOW -> Begins.NOW
        begins.kind == When.MYSELF -> Begins.MYSELF
        begins.at != null -> Begins.TIME
        else -> Begins.AFTER
    }
    val form = WhenForm(kind, begins.at != null && after.isNotEmpty(), after = after, rule = begins.rule ?: "done")
    return begins.at?.let { form.at(LocalDateTime.ofInstant(instant(it), zone)) } ?: form
}

/** What a task that is there has now, back into the form. */
fun formOf(start: Start?, zone: ZoneId): WhenForm = when {
    start == null -> WhenForm(Begins.MYSELF)
    start.due == null && start.after.isEmpty() -> WhenForm(if (start.wanted) Begins.NOW else Begins.MYSELF)
    else -> formOf(When(When.WAIT, start.at, zone.id, start.after.map { it.id }.ifEmpty { null }, start.rule), zone)
}

/** In one sentence: "After T-12, not before tomorrow 9:00". `keyOf`: what people call a task. */
fun When.words(now: LocalDateTime, zone: ZoneId, keyOf: (String) -> String): String {
    if (kind == When.NOW) return "Now"
    if (kind == When.MYSELF) return "You start it"
    val time = at?.let { timeWords(instant(it), now, zone) }
    val all = after.orEmpty().ifEmpty { null } ?: return time.orEmpty()
    val tasks = "After ${keyList(all.map(keyOf))}" + if (rule == "ended") (if (all.size == 1) " ends" else " end") else ""
    return if (time == null) tasks else "$tasks, not before ${inSentence(time)}"
}

/** The short cuts that make sense at this hour of this day. */
fun shortCuts(now: LocalDateTime): List<Pair<String, LocalDateTime>> = buildList {
    // Up to the next whole minute, so that it is an hour and not a bit less.
    val hour = now.plusHours(1).let { if (it.second == 0 && it.nano == 0) it else it.truncatedTo(ChronoUnit.MINUTES).plusMinutes(1) }
    add("In 1 hour" to hour)
    val (today, nine) = now.toLocalDate() to LocalTime.of(9, 0)
    if (now.hour < 18) add("This evening" to today.atTime(18, 0))
    add("Tomorrow 9:00" to today.plusDays(1).atTime(nine))
    val monday = today.with(TemporalAdjusters.next(DayOfWeek.MONDAY))
    if (monday > today.plusDays(1)) add("Monday 9:00" to monday.atTime(nine))
}
