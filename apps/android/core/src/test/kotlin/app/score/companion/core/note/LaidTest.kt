package app.score.companion.core.note

import app.score.companion.core.forAll
import app.score.companion.core.one
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Letters go to the place that the caret was in when they were typed, whatever changes around it. */
class LaidTest {
    /** One who writes, as the page does it: the field says its whole text, and that becomes a change. */
    private class Writer(text: String) {
        var laid = Laid.of(NoteText(text))
        var spot = laid.spotAt(0)
        /** What the field says; in a cell also a blank at its end, which the note doesn't have. */
        var says = shown()
        /** The text as somebody else would do it: with the caret as a sign of its own. */
        var beside = text
        var caret = 0
        var mine = ""

        val text get() = laid.text
        override fun toString() = "'$says' at $spot, caret $caret, ${laid.pieces.zip(laid.ids)}, ${text.map(Char::code)}"
        fun shown(): String = if (spot.isCell) laid.grid(spot.id)!!.words(spot.row, spot.column) else laid.shown(laid.indexOf(spot.id)).text
        fun place() = laid.placeOf(if (spot.isCell) spot.copy(at = atInWords(says, spot.at)) else spot)!!

        fun go(place: Int) {
            laid = laid.read()
            // A picture has no field.
            if (laid.pieces[laid.at(place)].kind == Kind.PICTURE) return
            spot = laid.spotAt(place)
            says = shown()
            caret = place()
        }

        fun type(sign: String) {
            val now = says.substring(0, spot.at) + sign + says.substring(spot.at)
            val n = laid.indexOf(spot.id)
            val change = if (spot.isCell) laid.grid(spot.id)!!.write(spot.row, spot.column, now)?.let { it.copy(from = it.from + laid.pieces[n].from, to = it.to + laid.pieces[n].from) } else laid.shown(n).changeTo(now)
            if (change != null) laid = laid.on(change, n)
            says = now
            spot = spot.copy(at = spot.at + sign.length)
            val written = if (spot.isCell) sign.replace("|", "\\|") else sign
            beside = beside.substring(0, caret) + written + beside.substring(caret)
            caret += written.length
            // A blank at a cell's end comes with the next letter.
            if (spot.isCell) { assertEquals(beside.filterNot { it == ' ' }, text.filterNot { it == ' ' }); beside = text; caret = place() }
            if (sign[0].isLetter()) mine += sign
        }

        fun elsewhere(changes: List<Change>) {
            var edge = 0..0
            for (change in changes.asReversed()) {
                val isAround = change.from < caret && change.to > caret
                beside = change.on(beside)
                edge = if (isAround) change.from..change.from + change.insert.length else edge.run { first + (if (change.to <= caret) change.more else 0)..last + (if (change.to <= caret) change.more else 0) }
                caret = if (isAround) change.from else if (change.to <= caret && !(change.from == change.to && change.from == caret && !(change.insert.endsWith("\n") && (change.from == 0 || beside[change.from - 1] == '\n')))) caret + change.more else caret
            }
            val was = spot
            val isStretch = laid.pieces[laid.indexOf(was.id)].kind == Kind.STRETCH
            val field = says
            val writing = if (spot.isCell) spot.copy(at = atInWords(says, spot.at)) else spot
            val before = shown()
            laid.with(changes.asReversed(), writing).let { (now, at) -> laid = now; spot = at!! }
            if (was.isCell && spot.isCell && shown() == before) { says = field; spot = spot.copy(at = was.at) } else says = shown()
            if (edge.last > 0 && place() in edge) caret = place()
            isHeld(was, isStretch)
        }

        /** What one writes in keeps its field, and stays what it is. */
        private fun isHeld(was: Spot, isStretch: Boolean) {
            val n = laid.indexOf(was.id)
            if (n < 0) return
            assertEquals("The caret stays in its field", was.id, spot.id)
            assertEquals("Code stays code", isStretch, laid.pieces[n].kind == Kind.STRETCH)
            if (was.isCell && !spot.isCell) {
                val tile = piecesOf(laid.note).let { all -> all.find { place() in it.from..<it.to } ?: all.last() }
                assertEquals("A grid that is still one: $text", null, if (tile.kind == Kind.TABLE) Table.of(text.substring(tile.from, tile.to).removeSuffix("\n"), true) else null)
            }
            assertTrue("A field became a grid", was.isCell || !spot.isCell)
        }

        fun check() {
            assertEquals(beside, text)
            assertEquals(text, laid.pieces.joinToString("") { text.substring(it.from, it.to) })
            assertEquals(laid.ids.size, laid.ids.toSet().size)
            for (id in laid.ids) if (laid.grid(id) == null) laid.pieces[laid.indexOf(id)].run { assertTrue("$this", !isMore || from > 0) }
            // Only the signs that draw a table, or blanks, may lie between where the caret should be and where it is.
            val now = place()
            assertTrue("The caret is at $now and not $caret in ${text.replace("\n", "/")}", text.substring(minOf(now, caret), maxOf(now, caret)).all { it in "|-: \t\r\n" })
            // Before the CR of its line's end, or before the end of the line above when its own went.
            assertTrue("In a field it is there exactly", spot.isCell || text.substring(minOf(now, caret), maxOf(now, caret)) in listOf("", "\r", "\n", "\r\n"))
            caret = now
            for (sign in mine) assertEquals("Each letter once: $sign in $text", 1, text.count { it == sign })
        }
    }

    private val lines = listOf("some words here", "more of them", "", "", "| a | b |\n| --- | --- |\n| c | d |", "| e | f |", "| x `y | z |", "| odd |", "```\ncode here\n```", "```", "- [ ] box", "a | b", "---", "&lt;div>".replace("&lt;", "<"))

    /** What another one does to it: lines above, below and around, words, cells, rows and columns. Nothing of `mine` goes. */
    private fun Random.changed(text: String, mine: String): String {
        val all = text.split("\n").toMutableList()
        repeat(nextInt(1, 4)) {
            val n = nextInt(all.size)
            val isFree = all[n].none { it in mine }
            when (nextInt(8)) {
                0, 1 -> all.add(n, one(lines))
                2 -> all.add(n + 1, one(lines))
                3 -> if (isFree && all.size > 1) all.removeAt(n)
                4 -> { val at = nextInt(all[n].removeSuffix("\r").length + 1); all[n] = all[n].substring(0, at) + one(listOf("new", " ", "| ", "`")) + all[n].substring(at) }
                5 -> all[n] = all[n].split(" ").joinToString(" ") { if (it.none { sign -> sign in mine } && it.any(Char::isLetter) && nextBoolean()) "other" else it }
                6 -> for (i in all.indices) if (all[i].startsWith("|")) all[i] = (if ("---" in all[i]) "| --- " else "| n ") + all[i]
                else -> if (isFree) all[n] = all[n].replaceFirst("| ", "")
            }
        }
        return all.joinToString("\n")
    }

    @Test
    fun `every letter ends beside its neighbours, in order, and none is lost`() = forAll(12_000) { random ->
        val end = random.one(listOf("\n", "\n", "\r\n"))
        val writer = Writer(List(random.nextInt(1, 9)) { random.one(lines) }.joinToString("\n").replace("\n", end))
        val steps = mutableListOf<String>()
        try {
            writer.go(random.nextInt(writer.text.length + 1))
            repeat(random.nextInt(4, 24)) { n ->
                when (random.nextInt(8)) {
                    0, 1, 2 -> repeat(random.nextInt(1, 4)) { writer.type("${(0x4E00 + writer.mine.length).toChar()}"); steps += "letter"; writer.check() }
                    3 -> random.one(listOf("`", "|", " ", "`", "-")).let { steps += "'$it'"; writer.type(it) }
                    4 -> random.nextInt(writer.text.length + 1).let { steps += "to $it"; writer.go(it) }
                    else -> random.changed(writer.text, writer.mine).let { new ->
                        steps += "elsewhere ${new.replace("\n", "/")}"
                        val changes = wordsBetween(NoteText(writer.text), NoteText(new))
                        assertEquals(new, NoteText(writer.text).on(changes).text)
                        writer.elsewhere(changes)
                    }
                }
                writer.check()
            }
        } catch (e: Throwable) {
            throw AssertionError("${e.message}; after $steps; $writer", e)
        }
    }

    /** Paragraphs, tables, code and boxes, each line but the blank ones once. */
    private fun Random.blocks(): List<String> = List(nextInt(2, 6)) { b ->
        when (nextInt(4)) {
            0 -> List(nextInt(1, 5)) { "words $b$it and ${nextInt(99)}" }
            1 -> listOf("| h${b}a | h${b}b |", "| --- | --- |") + List(nextInt(1, 4)) { "| c$b$it | d${nextInt(99)} |" }
            2 -> listOf("```") + List(if (nextInt(4) == 0) 90 else nextInt(1, 5)) { "code $b line $it with some words" } + "```"
            else -> listOf("| x$b | y$b |", "| --- | ---${"-".repeat(b)} |", "| odd$b `q | z |")
        }
    }.flatMap { it + "" }

    @Test
    fun `the caret goes with its line, whatever is written over it, also in the blank line above a table`() = forAll(12_000) { random ->
        val old = random.blocks()
        val text = old.joinToString("\n")
        val laid = Laid.of(NoteText(text))
        val spot = laid.spotAt(random.nextInt(text.length + 1))
        val place = laid.placeOf(spot) ?: return@forAll
        val mine = old[text.substring(0, place).count { it == '\n' }]
        if (mine.isBlank() || old.count { it == mine } > 1) return@forAll
        val new = old.toMutableList()
        repeat(random.nextInt(1, 5)) {
            val at = random.nextInt(new.size)
            when (random.nextInt(4)) {
                0 -> new.add(at, random.one(listOf("| n$it | m |", "new $it", "~~~${it}s")))
                1 -> if (new[at] != mine) new.removeAt(at)
                2 -> if (new[at] != mine) new[at] += " more"
                else -> if (new[at].isBlank()) new[at] = random.one(listOf("| n$it | m |", "new $it"))
            }
        }
        val all = new.joinToString("\n")
        val (now, at) = laid.with(wordsBetween(NoteText(text), NoteText(all)).asReversed(), spot)
        val there = now.placeOf(at!!)!!
        assertEquals(mine, all.substring(all.lastIndexOf('\n', there - 1) + 1).substringBefore('\n'))
    }

    @Test
    fun `after a piece grew only what stands there is cut anew, and what is written in stays as it is`() = forAll(2_000) { random ->
        val text = List(random.nextInt(1, 5)) {
            when (random.nextInt(3)) {
                0 -> List(random.nextInt(2, 60)) { "Paragraph $it with some words in it, as people write them.\n" }.joinToString("\n")
                1 -> "```\n" + List(random.nextInt(2, 160)) { "line $it of a log with some words\n" }.joinToString("") + "```\n"
                else -> "| a | b |\n|---|---|\n" + List(random.nextInt(1, 90)) { "| cell $it | two words |\n" }.joinToString("")
            }
        }.joinToString("\n")
        val first = Laid.of(NoteText(text))
        val (n, other) = random.nextInt(first.ids.size) to random.nextInt(first.ids.size)
        val end = first.pieces.fieldEnd(text, n)
        val grown = first.on(Change(end, end, random.one(listOf("x", "x".repeat(300), "words\n".repeat(400), "\n```\n", " `", "\n\n| y | z |\n|---|---|\n| 1 | 2 |"))), n)
        fun Laid.says(id: Long) = grid(id)?.let { grid -> (0..<grid.height).joinToString { row -> grid.words(row, 0) + "|" + grid.words(row, 1) } } ?: shown(indexOf(id)).text
        val id = grown.ids[other]
        val now = grown.read(if (grown.grid(id) == null) Spot(id, 0) else Spot(id, 0, 1, 0))
        assertEquals(grown.says(id), now.says(id))
        assertEquals(grown.grid(id) == null, now.grid(id) == null)
        assertEquals(now.text, now.pieces.joinToString("") { now.text.substring(it.from, it.to) })
        assertEquals(now.ids.size, now.ids.toSet().size)
        if (random.nextBoolean()) return@forAll
        // Plain letters make nothing else of the pieces around them.
        val letters = first.on(Change(end, end, "x".repeat(random.nextInt(1, 1_200))), n)
        val read = letters.read()
        if (first.grid(first.ids[n]) == null && first.pieces[n].kind == Kind.STRETCH) assertEquals(letters.ids - letters.ids[n], read.ids.filter { it in letters.ids } - letters.ids[n])
    }

    @Test
    fun `long code and a long table that is none are several fields, and only a grid is one`() {
        val code = "Top\n\n```\n" + (1..4_000).joinToString("") { "line $it of a log\n" } + "```\nend\n"
        val laid = Laid.of(NoteText(code))
        assertTrue("${laid.pieces.size}", laid.pieces.size > 30 && laid.pieces.all { it.to - it.from < 3_100 })
        assertEquals(listOf(Kind.STRETCH, Kind.CODE, Kind.STRETCH), laid.pieces.map { it.kind }.distinct().let { listOf(it[0], it[1], laid.pieces.last().kind) })
        assertEquals("One begins, the others go on", 1, laid.pieces.count { it.kind == Kind.CODE && !it.isMore })
        val rows = "| a | b |\n|---|---|\n" + "| one | two |\n".repeat(900)
        assertEquals(1, Laid.of(NoteText(rows)).pieces.count { it.kind == Kind.TABLE })
        val odd = Laid.of(NoteText("$rows| one |\n"))
        assertTrue(odd.pieces.size > 5)
        for (id in odd.ids) assertEquals(null, odd.grid(id))
        assertNotNull(Laid.of(NoteText(rows)).run { grid(ids[0]) })
    }
}
