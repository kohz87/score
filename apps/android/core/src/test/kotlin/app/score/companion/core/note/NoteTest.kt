package app.score.companion.core.note

import app.score.companion.core.forAll
import app.score.companion.core.one
import app.score.companion.core.text
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a note on the phone is built on: the text is Score's, sign for sign, and all else is a view of it. */
class NoteTest {
    private val odd = listOf(
        "# Plan", "- [ ] one", "- [x] two", "- three", "  - deeper", "1. first", "9) ninth", "> said", "**bold** and *thin*", "a_b_c __d__", "`code` ``a`b``", "[[Other note]] and [[a|b]]",
        "[words](https://example.org/x)", "![p](x.png)", "", "", "   ", "| a | b |", "| --- | :-: |", "| 1 | 2 |", "|a|", "a | b", "--- | ---", "```", "```js", "~~~~", "<div>", "<!-- x", "---", "tags: [a]", "...",
        "😀 emoji 👩‍👩‍👧", "مرحبا **بالعالم**", "你好 *世界*", "\t- tab", "a${0.toChar()}b", "\\* no", "~~gone~~", "***both***", "- ", "- [ ]", "${0xFEFF.toChar()}bom", "x\ry",
    )
    private fun Random.note(): String =
        (0..nextInt(14)).joinToString("") { (if (nextInt(4) == 0) text(12, "ab *_~`[]()|#->\\ ") else one(odd)) + one(listOf("\n", "\n", "\r\n")) }.let { if (nextBoolean()) it.trimEnd('\r', '\n') else it }

    /** A place that isn't in the middle of an emoji. */
    private fun Random.place(text: String, from: Int = 0): Int = nextInt(from, text.length + 1).let { if (it < text.length && text[it].isLowSurrogate()) it + 1 else it }

    @Test
    fun `pieces tile any text`() = forAll(3_000) { random ->
        val note = random.note()
        val pieces = piecesOf(note, random.one(listOf(1, 10, 40, 4_000)))
        assertEquals(note, pieces.joinToString("") { note.substring(it.from, it.to) })
        assertEquals(0, pieces.first().from)
        pieces.zipWithNext().forEach { (a, b) -> assertEquals(a.to, b.from); assertEquals('\n', note[a.to - 1]) }
        assertEquals(note.length, pieces.last().to)
    }

    @Test
    fun `tables, code, HTML and properties stand by themselves`() {
        val note = "---\ntags: [a]\n---\nHello\n\n| a | b |\n|---|---|\n| 1 | 2 |\nafter\n```\n| a | b |\n```\n<div>\nx\n\nend <b>x</b>\n<https://example.org>\n"
        assertEquals(listOf(Kind.PROPERTIES, Kind.STRETCH, Kind.TABLE, Kind.STRETCH, Kind.CODE, Kind.HTML, Kind.STRETCH), piecesOf(note).map { it.kind })
        assertEquals(listOf(Kind.TABLE, Kind.STRETCH), piecesOf("a | b\n--- | ---\n").map { it.kind })
        assertEquals(listOf(Kind.STRETCH), piecesOf("").map { it.kind })
    }

    @Test
    fun `a long text is cut at blank lines, and without any at a line's end`() {
        val long = piecesOf("Some words here.\n\n".repeat(1_000))
        assertTrue(long.all { it.to - it.from <= 4_020 } && long.size > 3)
        assertTrue(piecesOf("- an item\n".repeat(3_000)).all { it.to - it.from <= 3_010 })
    }

    @Test
    fun `what a field reports becomes the smallest change, with any line ends`() = forAll(4_000) { random ->
        val note = random.note()
        val pieces = piecesOf(note, 30)
        val n = random.nextInt(pieces.size)
        val end = pieces.fieldEnd(note, n)
        val shown = Shown(note, pieces[n].from, end)
        val from = random.place(shown.text)
        val to = random.place(shown.text, from)
        val insert = random.one(listOf("", "a", "ab", "\n", "b\na", "😀", "😁"))
        val now = shown.text.replaceRange(from, to, insert)
        val change = shown.changeTo(now)
        if (now == shown.text) return@forAll assertNull(change)
        checkNotNull(change)
        val after = change.on(note)
        assertTrue(change.from >= pieces[n].from && change.to <= end)
        assertEquals(note.substring(0, change.from), after.substring(0, change.from))
        assertEquals(note.substring(change.to), after.substring(change.from + change.insert.length))
        val grown = pieces.after(change, n)
        assertEquals(now, Shown(after, grown[n].from, grown.fieldEnd(after, n)).text)
        // Never more than was typed, and never half an emoji.
        assertTrue("$change for $insert", change.insert.count { it != '\r' } <= insert.length)
        assertTrue(change.insert.firstOrNull()?.isLowSurrogate() != true && change.insert.lastOrNull()?.isHighSurrogate() != true)
    }

    @Test
    fun `a new line ends as the one beside it`() {
        fun typed(note: String, now: String) = Shown(note, 0, note.length).changeTo(now)!!.on(note)
        assertEquals("a\r\nx\r\nb\r\n", typed("a\r\nb\r\n", "a\nx\nb\n"))
        assertEquals("a\r\nb\r\nc", typed("a\r\nb", "a\nb\nc"))
        assertEquals("a\nx\r\nb\r\n", typed("a\nb\r\n", "a\nx\nb\n"))
        assertEquals("ab\r\n", typed("a\r\nb\r\n", "ab\n"))
    }

    @Test
    fun `a change alters nothing outside its range`() = forAll(3_000) { random ->
        val note = random.note()
        val from = random.nextInt(note.length + 1)
        val change = Change(from, random.nextInt(from, note.length + 1), random.text(8, "ab\n"))
        val after = change.on(note)
        val moved = piecesOf(note, 20).after(change)
        assertEquals(note.substring(0, from) + change.insert + note.substring(change.to), after)
        assertEquals(after.length, moved.last().to)
        assertEquals(0, moved.first().from)
        moved.zipWithNext().forEach { (a, b) -> assertEquals(a.to, b.from) }
        assertEquals(note, change.opposite(NoteText(note)).on(after))
    }

    @Test
    fun `undoing everything gives the first text back`() = undoing()

    @Test
    fun `undo then redo is the same`() = undoing(1)

    private fun undoing(seed: Long = 2) = forAll(1_000, seed) { random ->
        val first = random.note()
        val undo = Undo()
        var note = first
        var at = 0L
        repeat(random.nextInt(1, 25)) {
            at += random.nextLong(2_000)
            val before = note
            when (random.nextInt(6)) {
                0 -> if (undo.canUndo) {
                    undo.undo().forEach { note = it.on(note) }
                    val back = note
                    undo.redo().forEach { note = it.on(note) }
                    assertEquals(before, note)
                    undo.undo().forEach { note = it.on(note) }
                    assertEquals(back, note)
                }
                1 -> undo.redo().forEach { note = it.on(note) }
                else -> {
                    val changes = List(random.nextInt(1, 4)) {
                        val from = random.nextInt(note.length + 1)
                        Change(from, random.nextInt(from, minOf(from + 5, note.length) + 1), random.text(4)).also { note = it.on(note) }
                    }
                    undo.did(NoteText(before), changes, at, random.nextBoolean())
                }
            }
        }
        while (undo.canUndo) undo.undo().forEach { note = it.on(note) }
        assertEquals(first, note)
    }

    @Test
    fun `letters within a second are one step`() {
        val undo = Undo()
        var note = ""
        "word".forEachIndexed { n, c -> undo.did(NoteText(note), listOf(Change(n, n, "$c")), n * 300L, true); note += c }
        undo.did(NoteText(note), listOf(Change(4, 4, "s")), 3_000, true); note += "s"
        undo.undo().forEach { note = it.on(note) }
        assertEquals("word", note)
        undo.undo().forEach { note = it.on(note) }
        assertEquals("", note)
    }

    private fun shown(text: String, hidden: List<Hidden>) = buildString { var at = 0; for (h in hidden) { append(text, at, h.from).append(h.shown); at = h.to }; append(text, at, text.length) }

    /** Words with marks around them, and the same words without. */
    private fun Random.marked(deep: Int): Pair<String, String> {
        val word = one(listOf("one", "two words", "😀", "مرحبا", "世界", "a1"))
        if (deep == 0) return word to word
        val (raw, plain) = marked(deep - 1)
        fun ends(sign: Char) = raw.first() == sign || raw.last() == sign
        return when (nextInt(6)) {
            0 -> (if (ends('*')) raw else "**$raw**") to plain
            1 -> (if (ends('~')) raw else "~~$raw~~") to plain
            2 -> "[$word](https://example.org/a_b_c)" to word
            3 -> "[[A *note*|$word]]" to word
            4 -> "`$word * [x`" to "$word * [x"
            else -> "$raw $word" to "$plain $word"
        }
    }

    @Test
    fun `a styled field shows every sign that isn't a mark`() = forAll(3_000) { random ->
        val lines = List(random.nextInt(1, 6)) {
            val all = List(random.nextInt(1, 4)) { random.marked(random.nextInt(3)) }
            val (mark, seen) = random.one(listOf("" to "", "# " to "", "- " to "$NO_WIDTH", "- [x] " to "$NO_WIDTH", "> " to "$NO_WIDTH", "2. " to "2. "))
            mark + all.joinToString(" ") { it.first } to seen + all.joinToString(" ") { it.second }
        }
        val text = lines.joinToString("\n") { it.first }
        assertEquals(lines.joinToString("\n") { it.second }, shown(text, marksOf(text).hiddenNow()))
    }

    @Test
    fun `in any text only marks are hidden, in order, and the caret's line shows its own`() = forAll(4_000) { random ->
        val text = random.note().replace("\r", "")
        val marks = marksOf(text)
        assertEquals(text, marks.lines.joinToString("\n") { text.substring(it.from, it.to) })
        val from = random.nextInt(text.length + 1)
        val to = random.nextInt(from, text.length + 1)
        for (hidden in listOf(marks.hiddenNow(), marks.hiddenNow(from, to))) {
            hidden.zipWithNext().forEach { (a, b) -> assertTrue("$hidden", a.to <= b.from) }
            for (h in hidden) {
                assertTrue(h.from < h.to && '\n' !in text.substring(h.from, h.to))
                assertTrue(!text[h.from].isLowSurrogate() && !text[h.to - 1].isHighSurrogate())
            }
            val without = Without(hidden)
            val seen = shown(text, hidden)
            assertEquals(seen.length, without.inShown(text.length))
            for (at in 0..seen.length) without.inText(at).let { place ->
                assertEquals(at, without.inShown(place))
                assertTrue(hidden.none { place >= it.from + it.shown.length && place < it.to })
            }
            for (at in text.indices) if (hidden.none { at in it.from until it.to }) assertEquals(text[at], seen[without.inShown(at)])
        }
        for (line in marks.lines) if (line.from <= to && line.to >= from && !line.isWhole) assertTrue(marks.hiddenNow(from, to).none { it.from in line.from until line.to })
        for (s in marks.styled) assertTrue(s.from < s.to && '\n' !in text.substring(s.from, s.to))
    }

    @Test
    fun `every press of the bar twice, where it is a switch, gives the text back`() = forAll(3_000) { random ->
        val text = List(random.nextInt(1, 5)) { random.one(listOf("one two", "", "three", "😀 four", "世界 五")) }.joinToString("\n")
        val from = random.place(text)
        val to = random.place(text, from)
        for (press in Press.entries) {
            val once = press.on(text, from, to)
            assertTrue(once.from in 0..once.to && once.to <= once.text.length)
            assertEquals("$press of $from to $to in '$text' gave $once", text, press.on(once.text, once.from, once.to).text)
        }
    }

    @Test
    fun `the bar on lists, headings and words`() {
        assertEquals(Edited("- [ ] one\n- [ ] two", 6, 19), Press.BOX.on("- one\ntwo", 0, 9))
        assertEquals("## Title", Press.HEADING.on("- [x] Title", 7, 7).text)
        assertEquals(Edited("a **word** b", 6), Press.BOLD.on("a word b", 4, 4))
        assertEquals(Edited("[[]]", 2), Press.LINK.on("", 0, 0))
        assertEquals("**a**\n- **b c**", Press.BOLD.on("a\n- b c", 0, 7).text)
        // Bold and italic don't take each other's stars.
        assertEquals("a ***word***", Press.ITALIC.on("a **word**", 5, 5).text)
        assertEquals("a *word*", Press.BOLD.on("a ***word***", 6, 6).text)
        assertEquals(Edited("- buy #milk", 11), Press.TAG.on("- buy milk", 10, 10))
        assertEquals("- buy milk", Press.TAG.on("- buy #milk", 11, 11).text)
    }

    @Test
    fun `Enter goes on with a list and ends it, and Backspace takes a mark whole`() {
        fun enter(text: String, at: Int = text.length) = (text.substring(0, at) + "\n" + text.substring(at)).let { afterEnter(text, it, at + 1) ?: Edited(it, at + 1) }
        assertEquals(Edited("- one\n- ", 8), enter("- one"))
        assertEquals(Edited("- [x] one\n- [ ] ", 16), enter("- [x] one"))
        assertEquals(Edited("  9. one\n  10. ", 15), enter("  9. one"))
        assertEquals(Edited("- one\n", 6), enter("- one\n- "))
        assertEquals(Edited("- on\n- e", 7), enter("- one", 4))
        assertEquals(Edited("# a\n", 4), enter("# a"))
        // At the start of a full item: an empty one above it, and the caret stays with the words.
        assertEquals(Edited("- \n- one", 5), enter("- one", 2))
        assertEquals(Edited("a\nb", 2), withoutMark("a\n- [ ] b", 8))
        assertEquals(Edited("", 0), withoutMark("  - ", 4))
        for ((text, caret) in listOf("- [ ] b" to 7, "# b" to 2, "1. b" to 3, "b" to 0)) assertNull(withoutMark(text, caret))
    }

    @Test
    fun `a table press changes only that table`() = forAll(2_000) { random ->
        val columns = random.nextInt(1, 5)
        val end = random.one(listOf("\n", "\r\n"))
        val pad = random.one(listOf("", " ", "  "))
        val cells = List(random.nextInt(1, 5)) { List(columns) { random.one(listOf("a", "", "b c", "x\\|y", "😀", "`c`")) } }
        fun line(all: List<String>) = all.joinToString("|", "|", "|") { pad + it + pad }
        val raw = (listOf(line(cells[0]), line(List(columns) { "---" })) + cells.drop(1).map(::line)).joinToString(end)
        val table = Table.of(raw)!!
        val row = random.nextInt(cells.size)
        val column = random.nextInt(columns)
        fun all(t: Table) = List(t.height) { r -> List(t.columns) { c -> t.words(r, c) } }
        assertEquals(cells.map { r -> r.map { it.replace("\\|", "|") } }, all(table))
        val words = random.text(6, "ab |\\\n")
        val written = Table.of(table.write(row, column, words)?.on(raw) ?: raw)!!
        assertEquals(all(table).map { it.toMutableList() }.also { it[row][column] = words.replace(Regex("\n+"), " ").trim() }, all(written))
        val taller = Table.of(table.addRow(row).on(raw))!!
        assertEquals(all(table).toMutableList().also { it.add(row + 1, List(columns) { "" }) }, all(taller))
        val wider = Table.of(table.addColumn(column).fold(raw) { text, change -> change.on(text) })!!
        assertEquals(all(table).map { r -> r.toMutableList().also { it.add(column + 1, "") } }, all(wider))
    }

    @Test
    fun `a row or a column goes, and nothing else of the table`() = forAll(2_000) { random ->
        val columns = random.nextInt(1, 5)
        val end = random.one(listOf("\n", "\r\n"))
        val side = if (columns > 1 && random.nextBoolean()) "" else "|"
        val cells = List(random.nextInt(1, 5)) { List(columns) { random.one(listOf("a", "b c", "x\\|y", "😀")) } }
        fun line(all: List<String>) = all.joinToString("|", side, side) { " $it " }
        val raw = (listOf(line(cells[0]), line(List(columns) { "---" })) + cells.drop(1).map(::line)).joinToString(end)
        val table = Table.of(raw)!!
        val row = random.nextInt(cells.size)
        val column = random.nextInt(columns)
        fun all(t: Table) = List(t.height) { r -> List(t.columns) { c -> t.words(r, c) } }
        fun done(changes: List<Change>) = Table.of(changes.fold(raw) { text, change -> change.on(text) })!!
        val shorter = table.removeRow(row)
        if (cells.size == 1) assertNull(shorter) else assertEquals(all(table).filterIndexed { n, _ -> n != row }, all(done(shorter!!)))
        val slimmer = table.removeColumn(column)
        if (columns == 1) assertNull(slimmer) else assertEquals(all(table).map { r -> r.filterIndexed { n, _ -> n != column } }, all(done(slimmer!!)))
    }

    @Test
    fun `ticking a box changes one sign`() = forAll(1_000) { random ->
        val text = random.note().replace("\r", "")
        for (line in marksOf(text).lines) {
            val change = tick(text, line)
            if (line.kind != LineKind.BOX) { assertNull(change); continue }
            val after = change!!.on(text)
            assertEquals(text.length, after.length)
            assertEquals(1, text.indices.count { text[it] != after[it] })
            assertEquals(!line.isDone, lineAt(after, line.from).isDone)
        }
    }

    @Test
    fun `a picture's line stands by itself, and a letter that looks like one doesn't`() {
        val note = NoteText("a\n$PICTURE\nb $PICTURE", listOf(Placed(2, NotePicture())))
        assertEquals(listOf(Piece(Kind.STRETCH, 0, 2), Piece(Kind.PICTURE, 2, 4), Piece(Kind.STRETCH, 4, 7)), piecesOf(note))
        val without = Change(2, 4, "")
        assertEquals("a\nb $PICTURE", note.on(without).text)
        assertEquals(note, note.on(without).on(without.opposite(note)))
    }

    @Test
    fun `an irregular table is never rewritten`() {
        for (raw in listOf("| a | b |\n|---|---|\n| 1 |", "| a | b |\n|---|---|\n| `x|y` |", "| a |", "| a | b |\n|---|\n")) assertNull(raw, Table.of(raw))
        assertNotNull(Table.of("a | b\n--- | ---\n1 | 2"))
        assertNotNull(Table.of(Table.NEW))
    }
}
