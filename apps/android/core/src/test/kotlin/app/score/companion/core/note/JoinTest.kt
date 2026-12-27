package app.score.companion.core.note

import app.score.companion.core.forAll
import app.score.companion.core.one
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.text
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Two sides change one note: what comes out of it, and what is sent. */
class JoinTest {
    private val picture = NotePicture("p", "image/png", 7)

    private fun Random.note(): NoteText {
        val lines = List(nextInt(1, 9)) { one(listOf("one", "two", "", "", "- [ ] three", "| a | b |\n|---|---|\n| 1 | 2 |", "😀", "$PICTURE", "x")) }
        val text = lines.joinToString(one(listOf("\n", "\n", "\r\n")))
        return NoteText(text, text.indices.filter { text[it] == PICTURE && nextInt(3) > 0 }.map { Placed(it, picture.copy(bytes = nextLong(3))) })
    }

    private fun Random.change(note: NoteText, insert: String): Change {
        fun place(from: Int) = nextInt(from, note.text.length + 1).let { if (it < note.text.length && note.text[it].isLowSurrogate()) it + 1 else it }
        val from = place(0)
        return Change(from, place(from).coerceAtMost(maxOf(from, note.text.length)).let { if (nextBoolean()) from else it }, insert)
    }

    private fun Random.changed(note: NoteText, sign: String): NoteText = (0 until nextInt(4)).fold(note) { text, n -> text.on(change(text, one(listOf("$sign$n", "\n$sign$n\n", "\n", "")))) }

    @Test
    fun `joining, both sides' lines are in the result, or it asks`() = forAll(6_000) { random ->
        val base = random.note()
        val mine = random.changed(base, "m")
        val theirs = random.changed(base, "t")
        val all = joined(base, mine, theirs) ?: return@forAll
        // As often as the side that has it more often than the base; and gone only as often as the two took it out.
        fun lines(note: NoteText) = note.text.split('\n').map { it.trimEnd('\r') }.groupingBy { it }.eachCount()
        val (b, m, t, a) = listOf(base, mine, theirs, all).map(::lines)
        for (line in m.keys + t.keys) {
            val (was, one, other) = listOf(b, m, t).map { it[line] ?: 0 }
            assertTrue("'$line' of $base, $mine and $theirs in $all", (a[line] ?: 0) >= maxOf(0, was - maxOf(0, was - one) - maxOf(0, was - other)) + maxOf(0, maxOf(one, other) - was))
        }
        assertEquals(all.pictures.map { it.at }.sorted(), all.pictures.map { it.at })
        for (at in all.pictures) assertEquals(PICTURE, all.text[at.at])
    }

    @Test
    fun `joining is the same from either side`() = forAll(6_000) { random ->
        val base = random.note()
        val mine = random.changed(base, "m")
        val theirs = random.changed(base, "t")
        val (one, other) = joined(base, mine, theirs) to joined(base, theirs, mine)
        assertTrue("$one and $other", if (one == null || other == null) one == other else one.isSame(other))
    }

    @Test
    fun `lines apart are joined, the same line and its neighbour are asked about, and a table is one line`() {
        fun joined(base: String, one: String, other: String) = joined(NoteText(base), NoteText(one), NoteText(other))?.text
        assertEquals("A\nb\nC", joined("a\nb\nc", "A\nb\nc", "a\nb\nC"))
        assertEquals("new\na\nb\nend\n", joined("a\nb\n", "new\na\nb\n", "a\nb\nend\n"))
        assertNull(joined("a\nb", "A\nb", "a\nB"))
        assertNull(joined("a", "aX", "aY"))
        assertEquals("aX", joined("a", "aX", "aX"))
        val table = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |"
        assertNull(joined("x\n$table\n\ny", "x\n${table.replace("a", "A")}\n\ny", "x\n${table.replace("4", "5")}\n\ny"))
        assertEquals("X\n\n${table.replace("4", "5")}", joined("x\n\n$table", "X\n\n$table", "x\n\n${table.replace("4", "5")}"))
    }

    @Test
    fun `the changes between two texts make one of the other`() = forAll(6_000) { random ->
        val old = random.note()
        val new = if (random.nextInt(4) == 0) random.note() else random.changed(old, "m")
        val changes = changesBetween(old, new)
        assertTrue("$changes on $old isn't $new", old.on(changes).isSame(new))
        changes.zipWithNext().forEach { (a, b) -> assertTrue(a.to <= b.from) }
    }

    @Test
    fun `changes one after the other are the same as all from the first text`() = forAll(6_000) { random ->
        val base = random.note()
        var now = base
        var all = emptyList<Change>()
        val done = mutableListOf<Change>()
        repeat(random.nextInt(8)) {
            val change = random.change(now, random.text(3, "ab\n")).let { if (random.nextInt(4) == 0) it.copy(insert = "$PICTURE", pictures = listOf(Placed(0, picture))) else it }
            done += change.opposite(now)
            now = now.on(change)
            all = all.then(change, base)
            assertTrue("$all on $base isn't $now", base.on(all).isSame(now))
            all.zipWithNext().forEach { (a, b) -> assertTrue("$all", a.to <= b.from) }
        }
        for (back in done.asReversed()) all = all.then(back, base)
        assertTrue(base.on(all).isSame(base))
    }

    @Test
    fun `what Score can't take at once goes one after the other`() = forAll(300) { random ->
        val file = Enclosed("00000000-0000-0000-0000-000000000000", "p", "image/png", 7, true, "key", "up")
        val base = random.note()
        var draft = NoteDraft("d", "n.md", etag = "e", base = base)
        repeat(random.nextInt(1, 5)) {
            val words = NoteText("a$PICTURE😀", listOf(Placed(1, picture.copy(file = file)))).let { if (random.nextBoolean()) it + it else NoteText("😀".repeat(random.nextInt(50_000))) }
            draft = draft.typed(Change(0, 0, "").let { random.change(draft.now, "") }.let { Change(it.from, it.to, words) })
        }
        val now = draft.now
        var score = base
        var rounds = 0
        while (draft.changes.isNotEmpty()) {
            val before = draft
            draft = draft.sending()
            val sent = draft.sent!!
            assertTrue(sent.isNotEmpty() && sent.size <= MOST_CHANGES && sent.sumOf { it.insert.length } <= MOST_SIGNS)
            assertTrue(sent.all { it.pictures.isEmpty() || (it.pictures.size == 1 && it.insert == "$PICTURE") })
            sent.zipWithNext().forEach { (a, b) -> assertTrue(a.to <= b.from) }
            assertEquals(now.text, draft.now.text)
            assertEquals(now.text, draft.unsent().now.text)
            assertTrue(before.now.isSame(draft.unsent().now))
            score = score.on(sent)
            draft = draft.arrived("e$rounds")
            assertTrue(score.isSame(draft.base))
            assertTrue(rounds++ < 20)
        }
        assertTrue(score.isSame(now))
    }
}
