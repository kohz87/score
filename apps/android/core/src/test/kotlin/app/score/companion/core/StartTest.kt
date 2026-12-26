package app.score.companion.core

import app.score.companion.core.api.GaveOut
import app.score.companion.core.api.Start
import app.score.companion.core.api.gaveOutWords
import app.score.companion.core.api.timeWords
import java.time.LocalDateTime
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** When a task begins, in words: the same ones as on Score's page (`start-words.test.ts` of the web). */
class StartTest {
    private val zone = ZoneId.of("Asia/Singapore")
    /** A Saturday. */
    private val now = LocalDateTime.of(2026, 12, 26, 15, 0)
    private fun at(day: LocalDateTime) = day.atZone(zone).toInstant()
    private fun start(wanted: Boolean = true, at: LocalDateTime? = null, rule: String = "done", vararg after: String) =
        Start(wanted, at?.let { at(it).toString() }, rule, after.map(Start::Before)).words(now, zone)

    @Test
    fun `a time is told as a person says it, in the time of the phone`() {
        val said = mapOf(
            now.withHour(17) to "Today 17:00", now.plusDays(1).withHour(9) to "Tomorrow 9:00", now.minusDays(1).withHour(9).withMinute(5) to "Yesterday 9:05",
            now.plusDays(2).withHour(9) to "Monday 9:00", now.plusDays(6) to "Friday 15:00", now.plusDays(7) to "2 Jan 15:00",
            now.plusDays(199) to "13 Jul 15:00", now.plusDays(200) to "14 Jul 2027, 15:00", now.minusDays(2) to "24 Dec 2026, 15:00",
        )
        for ((day, words) in said) assertEquals(words, timeWords(at(day), now, zone))
        // Eight hours are another day.
        assertEquals("Tomorrow 1:00", timeWords(LocalDateTime.of(2026, 12, 26, 17, 0).atZone(ZoneId.of("UTC")).toInstant(), now, zone))
    }

    @Test
    fun `what holds a task, and who starts it`() {
        val nine = now.plusDays(1).withHour(9)
        assertNull(start())
        assertEquals("Tomorrow 9:00", start(at = nine))
        assertEquals("After T-3", start(after = arrayOf("T-3")))
        assertEquals("After T-3 ends", start(rule = "ended", after = arrayOf("T-3")))
        assertEquals("After T-3 and T-4 end", start(rule = "ended", after = arrayOf("T-3", "T-4")))
        assertEquals("After T-3, T-4 and 2 more, not before tomorrow 9:00", start(at = nine, after = arrayOf("T-3", "T-4", "T-5", "T-6")))
        assertEquals("You start it", start(wanted = false))
        assertEquals("You start it. Tomorrow 9:00", start(wanted = false, at = nine))
        assertEquals("It was due yesterday 9:00. Score couldn’t start it then.", Start(true, late = at(now.minusDays(1).withHour(9)).toString()).lateWords(now, zone))
        assertNull(Start(true).lateWords(now, zone))
        assertThrows(IllegalArgumentException::class.java) { Start(true, "tomorrow") }
    }

    @Test
    fun `what a task waits for that it gave out`() {
        val nine = at(now.plusDays(1).withHour(9)).toString()
        val said = mapOf(
            listOf(GaveOut("T-7", asks = true)) to "Waits for T-7, which needs you.",
            listOf(GaveOut("T-7")) to "Waits for T-7.",
            listOf(GaveOut("T-7", paused = true)) to "Waits for T-7, which is paused.",
            listOf(GaveOut("T-7", at = nine)) to "Waits for T-7, which starts tomorrow 9:00.",
            // It was due, and is about to begin.
            listOf(GaveOut("T-7", at = at(now.minusDays(1)).toString())) to "Waits for T-7.",
            listOf(GaveOut("T-7", after = listOf("T-3", "T-4", "T-5"))) to "Waits for T-7, which starts after T-3, T-4 and 1 more.",
            listOf(GaveOut("T-7", at = nine, after = listOf("T-3"))) to "Waits for T-7, which starts after T-3, not before tomorrow 9:00.",
            listOf(GaveOut("T-7"), GaveOut("T-8", asks = true)) to "Waits for T-7, and for T-8, which needs you.",
            listOf(GaveOut("T-7"), GaveOut("T-8"), GaveOut("T-9"), GaveOut("T-10")) to "Waits for T-7, and for T-8, and 2 more.",
        )
        for ((all, words) in said) assertEquals(words, gaveOutWords(all, now, zone))
        assertNull(gaveOutWords(emptyList(), now, zone))
    }

    @Test
    fun `no day is told as another, wherever the clocks are changed`() = forAll(2_000) { random ->
        val place = ZoneId.of(random.one(listOf("Europe/Berlin", "America/New_York", "Asia/Singapore", "Australia/Lord_Howe", "UTC")))
        val then = LocalDateTime.of(2026, 1, 1, 0, 0).plusMinutes(random.nextInt(1_000_000).toLong()).atZone(place).toLocalDateTime()
        val today = then.plusHours(random.nextInt(-9_000, 9_000).toLong())
        val words = timeWords(then.atZone(place).toInstant(), today, place)
        val days = java.time.temporal.ChronoUnit.DAYS.between(today.toLocalDate(), then.toLocalDate())
        assertEquals(days == 0L, words.startsWith("Today"))
        assertEquals(days == 1L, words.startsWith("Tomorrow"))
        assertTrue(words, words.endsWith("%d:%02d".format(then.hour, then.minute)))
        // Without a year it lies ahead, and near.
        if (days < -1 || days >= 200) assertTrue(words, "${then.year}," in words)
    }
}
