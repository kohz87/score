package app.score.companion

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.text.TextRange
import app.score.companion.core.note.Change
import app.score.companion.core.note.Kind
import app.score.companion.core.note.NoteText
import app.score.companion.core.note.Spot
import app.score.companion.model.OpenNote
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The real note of the page without its page: fields that report late, others who write above, below and around the caret, and pieces that change their kind. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class OpenNoteTest {
    private val starts = listOf(
        "one two\n\nthree four\nfive\n\nsix\n",
        "top\n\n| a | b |\n| --- | --- |\n| c | d |\n| e | f |\n\nend\n",
        "| a | b |\n| --- | --- |\n| c |\n\n```\ncode here\nmore\n```\n\n- [ ] box\n- dot\n",
    )
    private val signs = listOf("w", " x", "\nline\n", "\n\n", "| y | z |\n", "`", "```\n", "- ", "|")

    /** Neither of two neighbours of mine is parted by the other or by a new place of the caret. */
    private fun Random.place(text: String): Int {
        while (true) nextInt(text.length + 1).let { at -> if (at == 0 || at == text.length || !(text[at - 1].isUpperCase() && text[at].isUpperCase())) return at }
    }

    private fun round(random: Random) {
        val start = NoteText(starts[random.nextInt(starts.size)])
        var kept = start
        val note = OpenNote(start, { 0L }) { kept = kept.on(it) }
        val mine = mutableListOf(StringBuilder())
        var field: TextFieldState? = null
        var letter = 0

        /** What the page does with it. */
        fun follow() {
            note.stay = null
            val go = note.go ?: return
            val grid = note.laid.grid(go.id)
            note.go = null
            if (grid != null) {
                field = TextFieldState(grid.words(go.row, go.column)).also { f -> f.edit { selection = TextRange(go.at.coerceIn(0, length)) } }
                note.enter(go.id, field, go.row, go.column)
            } else {
                field = note.field(go.id).also { f -> f.edit { selection = TextRange(go.at.coerceIn(0, length)) } }
                note.enter(go.id)
            }
        }
        fun enter() {
            note.writing?.let(note::leave)
            val n = random.nextInt(note.laid.ids.size).takeIf { note.laid.pieces[it].kind != Kind.PICTURE } ?: return
            val id = note.laid.ids[n]
            val grid = note.laid.grid(id)
            note.go = if (grid == null) Spot(id, random.place(note.textOf(id))) else {
                val (row, column) = random.nextInt(grid.height) to random.nextInt(grid.columns)
                Spot(id, random.place(grid.words(row, column)), row, column)
            }
            mine += StringBuilder()
            follow()
        }
        repeat(random.nextInt(5, 40)) {
            // After a frame the page has it read anew; what is written in stays as it is.
            if (note.isLeft && random.nextInt(3) > 0) {
                note.hearAll()
                val was = Triple(note.writing, note.cell, note.writing?.let { note.laid.grid(it)?.let { grid -> grid.words(note.cell!!.first, note.cell!!.second) } ?: note.textOf(it) })
                assertTrue(note.cut())
                assertEquals(was, Triple(note.writing, note.cell, note.writing?.let { note.laid.grid(it)?.let { grid -> grid.words(note.cell!!.first, note.cell!!.second) } ?: note.textOf(it) }))
                assertTrue(note.writing == null || note.laid.indexOf(note.writing) >= 0)
                note.stay = null
            }
            when (random.nextInt(10)) {
                0 -> enter()
                1 -> { note.writing?.let(note::leave); field = null }
                in 2..6 -> field?.takeIf { note.writing != null }?.let { f ->
                    val sign = 'A' + letter++ % 26
                    f.edit { val at = selection.max; replace(at, at, "$sign"); selection = TextRange(at + 1) }
                    mine.last().append(sign)
                    // Often the note hears of it only with the next thing that happens.
                    if (random.nextBoolean()) note.hear(note.writing!!)
                }
                else -> {
                    val text = kept.text
                    val at = random.place(text)
                    val to = if (random.nextInt(3) > 0) at else (at..minOf(text.length, at + random.nextInt(12))).last { end -> text.substring(at, end).none(Char::isUpperCase) }
                    val change = Change(at, to, if (random.nextInt(4) == 0) "" else signs[random.nextInt(signs.size)])
                    // What was typed and not heard of yet comes first, as in the app: then nothing is taken.
                    if (note.takeIn(listOf(change))) kept = kept.on(change)
                    follow()
                }
            }
            for (id in note.laid.ids) if (note.writing != id && note.laid.grid(id) == null) assertEquals(note.textOf(id), note.field(id).text.toString())
        }
        note.hearAll()
        assertEquals("The page and what is kept say the same", kept.text, note.laid.text)
        for (words in mine) assertTrue("$words isn’t together in:\n${kept.text}", words in kept.text)
    }

    @Test
    fun `each letter ends beside its neighbours, whatever comes from elsewhere`() = repeat(6_000) { n ->
        try { round(Random(n)) } catch (e: Throwable) { throw AssertionError("Round $n: ${e.message}", e) }
    }
}
