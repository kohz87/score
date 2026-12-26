package app.score.companion.core

import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.digestOf
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** When a card counts as read: every line of it stood whole on the screen, in whatever order. */
class ReadingTest {
    private fun card(command: String, calls: Int) = Approval(
        "a", "lead", "lead", "Title", command, emptyList(), null,
        if (calls == 0) null else Calls("score", "Gmail", "trash", List(calls) { Calls.Call(it, true, emptyList(), emptyList(), "{}") }), "2026-12-25T18:40:00Z",
    ).run { Approval(id, agentId, agentName, title, command, lines, chatId, list, at, until, digestOf(this)) }

    /** A piece as it is laid out: its lines, from where to where. */
    private class Piece(val width: Int, val lines: List<IntRange>, val height: Int) {
        /** The lines that stood whole on the screen since it was laid out like this. */
        val seen = mutableSetOf<Int>()
    }

    private fun Random.piece(width: Int): Piece {
        var y = nextInt(12)
        val lines = List(nextInt(1, 15)) { (y..<y + nextInt(5, TALLEST + 1)).also { y = it.last + 1 + nextInt(4) } }
        return Piece(width, lines, y + nextInt(12))
    }

    private fun Piece.glimpse(card: Approval, n: Int, from: Int, to: Int): Glimpse {
        val (top, bottom) = from.coerceIn(0, height) to to.coerceIn(0, height)
        return Glimpse(card.digest, n, top, maxOf(top, bottom), width, height, TALLEST)
    }

    @Test
    fun `a card whose top was never there is not read, however often its end was`() {
        val card = card("sixty lines", 0)
        val end = Review.of(card).saw(Glimpse(card.digest, 0, 3_340, 3_410, 300, 3_410, TALLEST))
        assertNull(end.yes(card))
        val both = end.saw(Glimpse(card.digest, 0, 0, 1_500, 300, 3_410, TALLEST))
        assertNull("The middle is missing", both.yes(card))
        assertNotNull(both.saw(Glimpse(card.digest, 0, 1_400, 3_400, 300, 3_410, TALLEST)).yes(card))
    }

    @Test
    fun `a line that stood there only in two halves was not read`() {
        val card = card("two halves", 0)
        val halves = Review.of(card).saw(Glimpse(card.digest, 0, 0, 100, 300, 200, TALLEST)).saw(Glimpse(card.digest, 0, 100, 200, 300, 200, TALLEST))
        assertNull(halves.yes(card))
        assertNotNull(halves.saw(Glimpse(card.digest, 0, 70, 130, 300, 200, TALLEST)).yes(card))
    }

    @Test
    fun `scrolled, turned, grown and changed in any order, a yes comes only when every line stood there whole`() {
        var (yeses, refused, fresh) = listOf(0, 0, 0)
        forAll(3_000) { random ->
            var card = card("0", random.nextInt(4))
            var review = Review.of(card)
            var width = 300
            var pieces = List(Review.piecesOf(card)) { random.piece(width) }
            var screen = random.nextInt(TALLEST * 2, 200)
            var y = random.nextInt(-100, 400)
            fun look() {
                var top = 0
                for ((n, piece) in pieces.withIndex()) {
                    val (from, to) = y - top to y + screen - top
                    piece.lines.forEachIndexed { at, line -> if (line.first >= from && line.last < to) piece.seen += at }
                    review = review.saw(piece.glimpse(card, n, from, to))
                    top += piece.height
                }
            }
            repeat(60) {
                val whole = pieces.sumOf { it.height }
                when (random.nextInt(40)) {
                    // The phone was turned: all lines stand otherwise.
                    0 -> { width = 900 - width; screen = random.nextInt(TALLEST * 2, 200); pieces = pieces.map { random.piece(width) }; fresh += 1 }
                    // One piece grew, such as with larger letters.
                    1 -> { val n = random.nextInt(pieces.size); pieces = pieces.mapIndexed { at, one -> if (at == n) Piece(width, one.lines.map { it.first + 7..it.last + 7 }, one.height + 7) else one } }
                    // Score has another card under the same id.
                    2 -> { card = card("${random.nextInt()}", random.nextInt(4)); review = Review.of(card, review); pieces = List(Review.piecesOf(card)) { random.piece(width) } }
                    // The same card once more.
                    3 -> review = Review.of(card, review)
                    // In by a notification.
                    4 -> y = random.nextInt(-20, whole)
                    // What the screen still told of the card before.
                    5 -> review = review.saw(Glimpse("another", random.nextInt(pieces.size), 0, 100, width, 100, TALLEST))
                    in 6..20 -> y = (y - random.nextInt(screen)).coerceAtLeast(-20)
                    else -> y = (y + random.nextInt(screen)).coerceAtMost(whole)
                }
                look()
                val isRead = pieces.all { it.seen.size == it.lines.size }
                if (review.yes(card) == null) refused += 1 else {
                    yeses += 1
                    assertTrue("A line was never there", isRead)
                }
            }
            // Slowly from the top to the end it is always enough.
            y = 0
            while (y < pieces.sumOf { it.height }) { look(); y += screen - TALLEST }
            assertNotNull(review.yes(card))
        }
        assertTrue("$yeses $refused $fresh", minOf(yeses, refused, fresh) > 1_000)
    }

    @Test
    fun `laid out otherwise it is read anew, also when it was read to its end`() {
        val card = card("turned", 0)
        val read = Review.of(card).saw(Glimpse(card.digest, 0, 0, 100, 300, 100, TALLEST))
        assertTrue(read.isRead)
        assertEquals(read, read.saw(Glimpse(card.digest, 0, 40, 40, 300, 100, TALLEST)))
        assertFalse(read.saw(Glimpse(card.digest, 0, 0, 0, 600, 60, TALLEST)).isRead)
    }

    private companion object { const val TALLEST = 24 }
}
