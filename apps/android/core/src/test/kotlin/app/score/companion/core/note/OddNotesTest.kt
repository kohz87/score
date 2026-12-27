package app.score.companion.core.note

import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The odd notes that Score's own tests use too (apps/server/test/fixtures/phone/odd-notes.json): what a phone is shown of each, and what writing there does to it. */
class OddNotesTest {
    private val all = Json.parseToJsonElement(javaClass.getResource("/odd-notes.json")!!.readText()).jsonObject.getValue("notes").jsonArray.map { it.jsonObject }.associate { one ->
        one.getValue("name").jsonPrimitive.content to NoteText(one.getValue("text").jsonPrimitive.content, one.getValue("pictures").jsonArray.map { it.jsonObject }.map { at ->
            fun number(name: String) = at.getValue(name).jsonPrimitive.int
            fun words(name: String) = at.getValue(name).jsonPrimitive.content
            Placed(number("at"), NotePicture(words("alt"), words("type"), number("bytes").toLong(), number("n")))
        })
    }

    @Test
    fun `each odd note is cut into pieces without losing a sign`() {
        assertTrue("${all.size}", all.size >= 27)
        for ((name, note) in all) {
            val pieces = piecesOf(note)
            assertEquals(name, note.text, pieces.joinToString("") { note.text.substring(it.from, it.to) })
            // A sign of the note's own is none.
            for (piece in pieces.filter { it.kind == Kind.PICTURE }) assertTrue(name, note.pictures.any { it.at in piece.from until piece.to })
            pieces.indices.filter { pieces[it].kind == Kind.STRETCH }.forEach { n -> marksOf(note.text.substring(pieces[n].from, pieces.fieldEnd(note.text, n))).hiddenNow() }
        }
    }

    @Test
    fun `a letter written anywhere in an odd note changes nothing else of it`() {
        val random = Random(27)
        for ((name, note) in all) repeat(60) {
            val pieces = piecesOf(note)
            val n = pieces.indices.filter { pieces[it].kind != Kind.PICTURE }.randomOrNull(random) ?: return@repeat
            val shown = Shown(note.text, pieces[n].from, pieces.fieldEnd(note.text, n))
            val at = random.nextInt(shown.text.length + 1).let { if (it in 1 until shown.text.length && shown.text[it].isLowSurrogate()) it - 1 else it }
            val change = shown.changeTo(shown.text.substring(0, at) + "Q" + shown.text.substring(at))!!
            val now = note.on(change)
            assertEquals(name, note.text.length + 1, now.text.length)
            val place = change.from
            assertEquals(name, note.text, now.text.removeRange(place, place + 1))
            assertEquals(name, note.pictures.map { it.picture }, now.pictures.map { it.picture })
            assertTrue(name, now.pictures.all { now.text[it.at] == PICTURE })
            assertTrue(name, now.on(change.opposite(note)).isSame(note))
        }
    }

    @Test
    fun `two writers in an odd note keep each letter of both`() {
        val random = Random(28)
        for ((name, note) in all) repeat(40) {
            fun written(sign: String) = random.nextInt(note.text.length + 1).let { at -> note.on(Change(at, at, sign)) }
            val (mine, theirs) = written("Q") to written("Z")
            val both = joined(note, mine, theirs) ?: return@repeat
            assertEquals(name, 1, both.text.count { it == 'Q' } - note.text.count { it == 'Q' })
            assertEquals(name, 1, both.text.count { it == 'Z' } - note.text.count { it == 'Z' })
            assertEquals(name, note.pictures.size, both.pictures.size)
        }
    }
}
