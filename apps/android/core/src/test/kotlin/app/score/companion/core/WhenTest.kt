package app.score.companion.core

import app.score.companion.core.api.scoreJson
import app.score.companion.core.task.Begins
import app.score.companion.core.task.Chosen
import app.score.companion.core.task.PASSED
import app.score.companion.core.task.When
import app.score.companion.core.task.WhenForm
import app.score.companion.core.task.chosenOf
import app.score.companion.core.task.formOf
import app.score.companion.core.task.shortCuts
import app.score.companion.core.task.words
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** When a new task begins: what the page says is what Score is sent, or a sentence why not. */
class WhenTest {
    private val berlin = ZoneId.of("Europe/Berlin")
    private val now = LocalDateTime.of(2027, 3, 27, 15, 0)
    private fun chosen(form: WhenForm) = chosenOf(form, now.atZone(berlin).toInstant(), berlin)
    private fun problem(form: WhenForm) = (chosen(form) as Chosen.Not).problem
    private val timed = WhenForm(Begins.TIME)

    @Test
    fun `what is missing or impossible is said`() {
        assertEquals("Choose a day and a time.", problem(timed))
        assertEquals("Choose a day and a time.", problem(timed.copy(date = "2027-03-28")))
        assertEquals("Choose a task it waits for.", problem(WhenForm(Begins.AFTER)))
        assertEquals("Choose a task it waits for.", problem(timed.at(now.plusDays(2)).copy(both = true)))
        assertEquals(PASSED, problem(timed.at(now)))
        assertTrue("two years" in problem(timed.at(now.plusYears(3))))
        // The night to 28 March has no 2:30 in Berlin.
        assertTrue("clocks change" in problem(timed.at(LocalDateTime.of(2027, 3, 28, 2, 30))))
        assertEquals(Chosen.Good(When(When.WAIT, "2027-03-28T01:00:00Z", "Europe/Berlin")), chosen(timed.at(LocalDateTime.of(2027, 3, 28, 3, 0))))
    }

    @Test
    fun `now and later keep their kind when they are sent, and a half that isn't shown isn't sent`() {
        val halves = WhenForm(date = "2027-04-01", time = "09:00", after = listOf("st_1"))
        assertEquals("""{"kind":"now"}""", scoreJson.encodeToString(When.serializer(), (chosen(halves) as Chosen.Good).begins))
        assertEquals("""{"kind":"myself"}""", scoreJson.encodeToString(When.serializer(), (chosen(halves.copy(begins = Begins.MYSELF)) as Chosen.Good).begins))
        assertEquals(When(When.WAIT, after = listOf("st_1"), rule = "done"), (chosen(halves.copy(begins = Begins.AFTER)) as Chosen.Good).begins)
        assertEquals(null, (chosen(halves.copy(begins = Begins.TIME)) as Chosen.Good).begins.after)
    }

    @Test
    fun `whatever is chosen comes back into the page as it was, and is never in the past`() = forAll(3_000) { random ->
        val zone = ZoneId.of(random.one(listOf("Europe/Berlin", "Asia/Singapore", "America/St_Johns", "Australia/Lord_Howe", "UTC")))
        val at = Instant.ofEpochSecond(1_800_000_000L + random.nextLong(60_000_000))
        val form = WhenForm(
            random.one(Begins.entries), random.nextBoolean(), after = List(random.nextInt(4)) { "st_$it" }, rule = random.one(listOf("done", "ended")),
        ).at(LocalDateTime.ofInstant(at.plusSeconds(random.nextLong(-100_000, 60_000_000)), zone))
        val good = chosenOf(form, at, zone) as? Chosen.Good ?: return@forAll
        val time = good.begins.at?.let(Instant::parse)
        assertEquals(form.hasTime, time != null)
        if (time != null) assertTrue(time > at && Duration.between(at, time).toDays() <= 730)
        // The same moment again, whichever half was chosen first. In the hour that comes twice the page can't tell which: the first is meant.
        val again = chosenOf(formOf(good.begins, zone), at, zone)
        assertEquals(good, again)
        assertTrue(good.begins.words(LocalDateTime.ofInstant(at, zone), zone) { "T-1" }.isNotBlank())
    }

    @Test
    fun `it is said in the words of Score's page`() {
        val nine = "2027-03-28T07:00:00Z"
        fun said(begins: When) = begins.words(now, berlin) { it.replace("st_", "T-") }
        assertEquals("Now", said(When()))
        assertEquals("You start it", said(When(When.MYSELF)))
        assertEquals("Tomorrow 9:00", said(When(When.WAIT, nine)))
        assertEquals("After T-1, not before tomorrow 9:00", said(When(When.WAIT, nine, after = listOf("st_1"))))
        assertEquals("After T-1 and T-2 end", said(When(When.WAIT, after = listOf("st_1", "st_2"), rule = "ended")))
    }

    @Test
    fun `the short cuts are still to come, whatever the hour`() = forAll(2_000) { random ->
        val at = now.plusMinutes(random.nextLong(20_000)).plusSeconds(random.nextLong(60))
        val cuts = shortCuts(at)
        assertTrue(cuts.all { (_, time) -> time > at })
        assertEquals(cuts.size - 1, cuts.drop(1).map { it.second }.distinct().size)
        assertTrue(Duration.between(at, cuts.first().second).toMinutes() in 60..61)
    }
}
