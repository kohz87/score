package app.score.companion.core.api

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

// Reports as Score counted them (decision 235). The app adds nothing up: what isn't known is said, and never as $0.

private fun usd(amount: Double?) = require(amount == null || amount.isFinite() && amount >= 0) { "amount" }

/** An amount, with what it leaves out. `counted` false: Score knows only that something isn't known. */
@Serializable
class Spend(val usd: Double?, val estimated: Boolean = false, val unknownRuns: Int = 0, val counted: Boolean = true, val openRuns: Int = 0) {
    init { usd(usd); count(unknownRuns); count(openRuns) }

    /** What the amount leaves out, in the words of Score's own page; null: nothing. */
    fun gap(): String? = listOfNotNull(
        if (unknownRuns == 0) null else if (!counted) "some runs not known" else "$unknownRuns ${if (unknownRuns == 1) "run" else "runs"} not known",
        if (openRuns == 0) null else "$openRuns still running",
    ).ifEmpty { null }?.joinToString(" · ")

    /** On one line, and never without what it leaves out. */
    fun words(): String = listOfNotNull(usd?.let { money(it) + if (estimated) " estimated" else "" }, gap()).ifEmpty { listOf("unknown") }.joinToString(" · ")
}

@Serializable
class Report(
    val range: String, val at: String, val billed: Spend, val tokens: Tokens?, val bars: List<Bar>, val coding: Coding?, val agents: List<ByAgent>, val wrong: Wrong,
) {
    init { most(bars, 7); most(agents, MOST); require(bars.all { it.usd == null || it.usd >= 0 }) }

    /** When Score counted. */
    @Transient
    val counted: Instant = instant(at)

    /** `some`: more were used than Score was told. */
    @Serializable
    class Tokens(val read: Long, val written: Long, val some: Boolean) {
        init { require(read >= 0 && written >= 0) { "tokens" } }

        fun words(): String = "${if (some) "At least " else ""}${tokens(read)} tokens read, ${tokens(written)} written"
    }

    /** `usd` null: not known. `some`: it leaves something out. */
    @Serializable
    class Bar(val label: String, val usd: Double?, val some: Boolean) { init { usd(usd) } }

    /** What coding agents used, at the price of an API: a gauge beside the money, never in it. */
    @Serializable
    class Coding(val usd: Double?, val atMost: Boolean = false, val noPriceRuns: Int = 0, val notCounted: Int = 0) {
        init { usd(usd); count(noPriceRuns); count(notCounted) }

        fun words(): String = if (usd == null) "no price" else "≈ ${money(usd)}${if (atMost) " at most" else ""}"

        /** What isn't in it; null: nothing. */
        fun gap(): String? = listOfNotNull(
            if (noPriceRuns == 0) null else "${runs(noPriceRuns)} of a model without a price",
            if (notCounted == 0) null else "${runs(notCounted)} without tokens",
        ).ifEmpty { null }?.let { "Not in it: ${it.joinToString(", ")}." }
    }

    /** `spend` null: only a program on the person's own plan ran, so nothing was billed. */
    @Serializable
    class ByAgent(val id: String, val name: String, val color: String, val shape: String, val finished: Int, val spend: Spend?) { init { id(id); count(finished) } }

    @Serializable
    class Wrong(val items: List<Item>, val more: Int = 0) {
        init { most(items, 50); count(more) }

        /** Where it leads, if this phone sees that: its task, else its chat. */
        @Serializable
        class Item(
            val id: String, val title: String, val why: String?, val at: String, val agentId: String?, val count: Int = 1,
            val taskId: String? = null, val chatId: String? = null, val topicId: String? = null,
        ) {
            init { require(count > 0); listOfNotNull(taskId, chatId, topicId).forEach(::id) }

            @Transient
            val happened: Instant = instant(at)
        }
    }
}

private val DAY = DateTimeFormatter.ofPattern("EEE H:mm", Locale.ENGLISH)
private val DATE = DateTimeFormatter.ofPattern("d MMM H:mm", Locale.ENGLISH)

/** Something that has happened, in a sentence: "today 14:10", "yesterday 9:30", "Wed 14:10", "5 Dec 14:10". */
fun pastWords(at: Instant, now: LocalDateTime, zone: ZoneId): String {
    val then = at.atZone(zone).toLocalDateTime()
    return when (ChronoUnit.DAYS.between(then.toLocalDate(), now.toLocalDate())) {
        0L, 1L -> inSentence(timeWords(at, now, zone))
        in 2L..6L -> DAY.format(then)
        in 7L..199L -> DATE.format(then)
        else -> timeWords(at, now, zone)
    }
}

private fun runs(n: Int) = "$n ${if (n == 1) "run" else "runs"}"

/** "$2.57", "$1,204.50", "<$0.01": what was spent never looks like nothing. */
fun money(usd: Double): String {
    val cents = BigDecimal(usd).setScale(2, RoundingMode.HALF_UP)
    return if (usd > 0 && cents.signum() == 0) "<$0.01" else "$" + String.format(Locale.ROOT, "%,.2f", cents)
}

/** Over a bar, where there is little room: "0.42", "12", "1.2K". The whole amount is read out. */
fun barMoney(usd: Double): String = when {
    usd == 0.0 -> "0"
    usd < 9.995 -> money(usd).replace("$", "")
    usd < 999.5 -> String.format(Locale.ROOT, "%.0f", usd)
    else -> String.format(Locale.ROOT, "%.1fK", usd / 1_000)
}

/** "940", "214,000", "3.1 million". */
fun tokens(n: Long): String = when {
    n < 10_000 -> String.format(Locale.ROOT, "%,d", n)
    n < 999_500 -> String.format(Locale.ROOT, "%,d", (n + 500) / 1_000 * 1_000)
    else -> BigDecimal(n).movePointLeft(6).setScale(1, RoundingMode.HALF_UP).stripTrailingZeros().let { String.format(Locale.ROOT, if (it.scale() > 0) "%,.1f million" else "%,.0f million", it) }
}
