package app.score.companion.core

import app.score.companion.core.words.Block
import app.score.companion.core.words.Budget
import app.score.companion.core.words.LONGEST_TEXT
import app.score.companion.core.words.Mark
import app.score.companion.core.words.Marked
import app.score.companion.core.words.addressOf
import app.score.companion.core.words.blocksOf
import app.score.companion.core.words.markedOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownTest {
    /** As `text{MARK:what it covers}`. */
    private fun said(marked: Marked) = marked.text + marked.spans.joinToString("") { "{${it.mark}:${marked.text.substring(it.from, it.to)}${it.address?.let { a -> " $a" } ?: ""}}" }
    private fun line(text: String) = said(markedOf(text))
    private fun blocks(text: String) = blocksOf(text)
    private fun isCut(text: String) = Budget().also { blocksOf(text, it) }.isCut
    private fun show(block: Block): String = when (block) {
        is Block.Paragraph -> "p${block.depth} ${said(block.text)}"
        is Block.Heading -> "h${block.level} ${said(block.text)}"
        is Block.Item -> "${block.sign}${block.depth}${block.isDone ?: ""} ${said(block.text)}"
        is Block.Code -> "code${block.depth} ${block.language} ${block.text}"
        is Block.Quote -> "quote[${block.blocks.joinToString("; ", transform = ::show)}]"
        is Block.Table -> "table ${(listOf(block.head) + block.rows).joinToString(" / ") { it.joinToString(",", transform = ::said) }}"
        is Block.Rule -> "rule"
        is Block.Drawing, is Block.Picture -> error("Nothing is drawn unless it is asked for")
    }
    private fun shown(text: String) = blocks(text).map(::show)

    @Test
    fun `words in a line`() {
        assertEquals("a b c{BOLD:b}", line("a **b** c"))
        assertEquals("both{BOLD:both}{ITALIC:both}", line("***both***"))
        assertEquals("out in{BOLD:out in}{ITALIC:in}", line("**out *in***"))
        assertEquals("gone{STRIKE:gone}", line("~~gone~~"))
        assertEquals("run a_file_name now{CODE:a_file_name}", line("run `a_file_name` now"))
        assertEquals("a_file_name and 2 * 3 * 4", line("a_file_name and 2 * 3 * 4"))
        assertEquals("a ` b{CODE:a ` b}", line("`` a ` b ``"))
        assertEquals("**not closed and this{ITALIC:this}", line("**not closed and *this*"))
        assertEquals("*as it is*", line("\\*as it is\\*"))
        assertEquals("词。后{BOLD:词。}", line("**词。**后"))
    }

    @Test
    fun `links are only what a browser opens, and say where they lead`() {
        assertEquals("see the page.{LINK:the page https://example.org/a}{BOLD:page}", line("see [the **page**](https://example.org/a)."))
        assertEquals("(https://example.org/a_(b)){LINK:https://example.org/a_(b) https://example.org/a_(b)}", line("(https://example.org/a_(b))"))
        assertEquals("a photo{LINK:a photo https://example.org/p.png}", line("![a photo](https://example.org/p.png \"Title\")"))
        for (none in listOf("[x](javascript:alert(1))", "[x](intent://a#Intent;end)", "[x](/home/me/a.md)", "[x](content://a/b)", "[x](https://google.com@evil.example/)", "[x](tel:1)"))
            assertTrue(none, markedOf(none).run { spans.none { it.mark == Mark.LINK } && text == none })
        assertNull(addressOf("https://bank.example:pass@evil.example/"))
        // A letter of another alphabet that looks the same shows as what it is.
        assertEquals("xn--pple-43d.com", addressOf("https://аpple.com")!!.host)
    }

    @Test
    fun `lines, lists, code, quotes and tables`() {
        assertEquals(listOf("h2 Title", "p0 one\ntwo", "rule", "p0 three"), shown("## Title ##\none\ntwo\n\n---\nthree"))
        assertEquals(listOf("•0 a", "•1 b\nmore", "•0 c", "1.0 d", "p0 after"), shown("- a\n  - b\n    more\n- c\n1. d\n\nafter"))
        assertEquals(listOf("•0true done", "•0false open"), shown("- [x] done\n- [ ] open"))
        assertEquals(listOf("•0 a", "code1 kt fun x()\n  y", "p1 still a"), shown("- a\n  ```kt\n  fun x()\n    y\n  ```\n\n  still a"))
        assertEquals(listOf("code0  no end\n**b**"), shown("```\nno end\n**b**"))
        assertEquals(listOf("quote[p0 said; •0 this; quote[p0 deeper]]", "p0 end"), shown("> said\n> - this\n> > deeper\n\nend"))
        assertEquals(listOf("p0 before", "table a,b / 1,x|y / 2,", "p0 end"), shown("before\n| a | b |\n|---|:-:|\n| 1 | x\\|y |\n| 2 |\n\nend"))
        assertEquals(listOf("table a,b / a|b{CODE:a|b},2"), shown("a|b\n-|-\n`a|b`|2"))
        assertEquals(listOf("p0 this | isn't a table"), shown("this | isn't a table"))
    }

    @Test
    fun `HTML is shown as it was written`() {
        assertEquals(listOf("code0 html <script>alert(1)</script>\n<p>x", "p0 after"), shown("<script>alert(1)</script>\n<p>x\n\nafter"))
        assertEquals(listOf("p0 a <b>b</b>"), shown("a <b>b</b>"))
        assertEquals(listOf("p0 <https://example.org/>{LINK:https://example.org/ https://example.org/}"), shown("<https://example.org/>"))
    }

    private fun allOf(blocks: List<Block>): List<Marked> = blocks.flatMap {
        when (it) {
            is Block.Paragraph -> listOf(it.text)
            is Block.Heading -> listOf(it.text)
            is Block.Item -> listOf(Marked(it.sign.takeIf { sign -> sign != "•" }.orEmpty() + it.isDone?.let { done -> if (done) "x" else "" }.orEmpty()), it.text)
            is Block.Code -> listOf(Marked(it.language.takeIf { name -> name != "html" }.orEmpty()), Marked(it.text))
            is Block.Quote -> allOf(it.blocks)
            is Block.Table -> it.head + it.rows.flatten()
            is Block.Rule, is Block.Drawing, is Block.Picture -> emptyList()
        }
    }

    private val pieces = listOf("*", "**", "_", "~~", "`", "```", "~~~", "[", "]", "](", ")", "(", "https://a.b/", "<", ">", "|", "|-|-|", "- ", "1. ", "# ", "\n", "\n\n", "  ", "    ", "\\", "!", "--", "[ ] ", "a", "b", "c1", "字", "😀", " ")

    @Test
    fun `whatever it holds, it never throws, no letter is lost or moved, and each mark covers something`() = forAll(20_000) { random ->
        val text = List(random.nextInt(60)) { random.one(pieces) }.joinToString("")
        val found = allOf(blocks(text))
        for (one in found) for (span in one.spans) {
            assertTrue(span.from in 0 until span.to && span.to <= one.text.length)
            assertEquals(span.mark == Mark.LINK, span.address != null)
        }
        // Where a link leads stands in its mark, not among the words.
        if ("](" !in text) assertEquals(text, text.filter(Char::isLetterOrDigit), found.joinToString("") { it.text }.filter(Char::isLetterOrDigit))
    }

    @Test
    fun `signs that nobody sees are gone, and a long text is cut`() {
        assertEquals("abc", markedTextOf("a\u202eb\u200bc"))
        // Persian, and a family of one sign, need theirs.
        assertEquals("می\u200cخواهم 👩\u200d👧", markedTextOf("می\u200cخواهم 👩\u200d👧"))
        assertFalse(isCut("x".repeat(LONGEST_TEXT)))
        assertTrue(isCut("😀".repeat(LONGEST_TEXT)))
        assertFalse(markedTextOf("😀".repeat(LONGEST_TEXT)).last().isHighSurrogate())
    }

    private fun markedTextOf(text: String) = allOf(blocks(text)).joinToString("") { it.text }

    private fun count(blocks: List<Block>): Int = blocks.sumOf { if (it is Block.Quote) 1 + count(it.blocks) else 1 }

    @Test
    fun `no message holds more than there is room for, all its parts together, and it says when something is left out`() = forAll(2_000) { random ->
        val budget = Budget()
        val piece = List(1 + random.nextInt(8)) { random.one(pieces) }.joinToString("") + random.one(listOf("", "\n", "\n\n"))
        val texts = List(1 + random.nextInt(4)) { piece.repeat(1 + random.nextInt(40_000 / piece.length.coerceAtLeast(1))) }
        val found = texts.flatMap { blocksOf(it, budget) }
        assertTrue(count(found) <= 300)
        assertTrue(allOf(found).size <= 900 && allOf(found).sumOf { it.text.length } <= LONGEST_TEXT + 1_000)
        assertTrue(allOf(found).sumOf { it.spans.size } <= 1_000)
        val said = allOf(found).joinToString("") { it.text }.filter(Char::isLetterOrDigit)
        val more = found.any(::isShort)
        if (!budget.isCut && !more && texts.none { "](" in it }) assertEquals(texts.joinToString("").filter(Char::isLetterOrDigit), said)
    }

    private fun isShort(block: Block): Boolean = (block is Block.Table && block.more > 0) || (block is Block.Quote && block.blocks.any(::isShort))

    @Test
    fun `a long table says how many rows it leaves out, and what stands behind it is there`() {
        val (table, after) = blocks("|a|b|c|\n|-|-|-|\n" + "|1|2|3|\n".repeat(150) + "\nafter")
        assertEquals(99 to 51, (table as Block.Table).run { rows.size to more })
        assertEquals("p0 after", show(after))
    }

    /** Each of these made some reader of Markdown somewhere work for minutes. */
    @Test
    fun `no text takes long`() {
        blocks("warm up *a* `b` [c](https://d.e)")
        val hard = listOf("*a ", "**a", "a*", "_a_*", "`", "`a``", "[", "[a](", "[a](b", "![", "]", "http://", "https://a.b/(", "a.b/)", "> ", ">", "- ", "1. ", "|", "|-", "|a\n|-\n", "\\", "<a", "~~a", "***a", "#", "```\n", " \n", "    ", "*_~~")
        for (one in hard) for (text in listOf(one.repeat(LONGEST_TEXT / one.length), "https://a.b/" + one.repeat(LONGEST_TEXT / one.length - 20))) {
            val from = System.nanoTime()
            blocks(text)
            val ms = (System.nanoTime() - from) / 1_000_000
            assertTrue("$one took $ms ms", ms < 1_500)
        }
    }
}
