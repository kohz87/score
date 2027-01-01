package app.score.companion.core

import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.Yes
import app.score.companion.core.answer.digestOf
import app.score.companion.core.answer.jobWords
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The yes for the rest of the job: only to the very words that were read, and never in the place of the yes for once. */
class ForJobTest {
    private val words = "Exactly this command, in this folder, until the job ends, 12 hours at most"
    private val hidden = 0x200b.toChar()
    private val mails = Calls("score", "Gmail", "trash", listOf(Calls.Call(1, true, shown = "{}")))
    private fun card(command: String = "npm run check", forJob: String? = words, list: Calls? = null, onlyInScore: String? = null) =
        Approval("a", "builder", "builder", "Title", command, listOf("One line"), null, list, "2026-12-25T18:40:00Z")
            .run { Approval(id, agentId, agentName, title, this.command, lines, chatId, this.list, at, until, digestOf(this), onlyInScore, forJob) }
    private fun Review.all(piece: Int) = saw(Glimpse(keyOf(piece), piece, 0, 100, 300, 100, 20))

    @Test
    fun `what it covers isn't in the digest, and is offered only where the yes for once is`() {
        assertEquals(card(forJob = null).digest, card().digest)
        assertEquals(words, jobWords(card()))
        for (not in listOf(null, "", "  ", "Exactly$hidden this", "Exactly this${0x202e.toChar()}")) assertNull(jobWords(card(forJob = not)))
        assertNull(jobWords(card(onlyInScore = "In Score.")))
        assertNull(jobWords(card(command = "ls$hidden")))
        assertNull(jobWords(card(list = mails)))
    }

    @Test
    fun `the yes for once waits for all above it, the one for the job for its own words too`() {
        val card = card()
        val once = Review.of(card).all(0)
        assertNotNull(once.yes(card))
        assertNull(once.yes(card)!!.covers)
        assertNull(once.yesForJob(card))
        val wordsOnly = Review.of(card).all(1)
        assertNull(wordsOnly.yes(card))
        assertNull(wordsOnly.yesForJob(card))
        assertEquals(words, once.all(1).yesForJob(card)!!.covers)
        // A glimpse of that place that names only the card says nothing about these words.
        assertNull(once.saw(Glimpse(card.digest, 1, 0, 100, 300, 100, 20)).yesForJob(card))
        // Other words: the card stays read, they don't, and the old reading allows neither.
        val other = card(forJob = "Every command")
        val after = Review.of(other, once.all(1))
        assertNotNull(after.yes(other))
        assertNull(after.yesForJob(other))
        assertNull(after.yesForJob(card))
        assertNull(once.all(1).yesForJob(other))
        assertEquals("Every command", after.all(1).yesForJob(other)!!.covers)
    }

    @Test
    fun `in any order of reading and changing, it comes only from the very card and words that were read`() {
        var (yeses, onces, noes) = listOf(0, 0, 0)
        forAll(2_000) { random ->
            fun new() = card("run ${random.nextInt(2)}", listOf(null, words, "Every command").random(random), if (random.nextInt(5) == 0) mails else null)
            var card = new()
            var review = Review.of(card)
            // What the test itself remembers: of which card, and of which words, everything stood there.
            val read = mutableSetOf<String>()
            repeat(20) {
                if (random.nextInt(5) == 0) {
                    val next = new()
                    if (next.digest != card.digest) read.clear() else if (next.forJob != card.forJob) read.removeIf { it.startsWith("words") }
                    review = Review.of(next, review)
                    card = next
                } else {
                    val piece = random.nextInt(-1, 4)
                    // Sometimes what the screen still tells of another card, or of other words.
                    val (of, its) = if (random.nextInt(3) == 0) new().let { Review.of(it) to it } else review to card
                    review = review.saw(Glimpse(of.keyOf(piece), piece, 0, 100, 300, 100, 20))
                    val isCard = its.digest == card.digest
                    if (isCard && piece in 0..<Review.piecesOf(card)) read += "piece $piece"
                    if (isCard && piece == Review.piecesOf(card) && its.forJob == card.forJob) read += "words ${card.forJob}"
                }
                val isRead = (0..<Review.piecesOf(card)).all { "piece $it" in read }
                assertEquals(isRead, review.yes(card) != null)
                assertNull(review.yes(card)?.covers)
                val yes = review.yesForJob(card)
                assertEquals(isRead && card.list == null && card.forJob != null && "words ${card.forJob}" in read, yes != null)
                if (yes != null) {
                    yeses += 1
                    assertEquals(card.forJob to card.digest, yes.covers to yes.digest)
                } else if (isRead) onces += 1 else noes += 1
            }
        }
        assertTrue("$yeses $onces $noes", minOf(yeses, onces, noes) > 500)
    }

    @Test
    fun `no two different yeses are the same bytes`() {
        var same = 0
        forAll(3_000) { random ->
            fun word() = listOf("a", "b", "", "1", "a1").random(random)
            // Card, digest, then nothing, the ticks, or the words.
            fun yes(): Triple<String, String, Any?> = Triple(word(), word(), listOf(null, List(random.nextInt(3)) { random.nextInt(3) }, word()).random(random))
            fun bytes(of: Triple<String, String, Any?>) = of.third.let { more ->
                Yes(of.first, of.second, (more as? List<*>)?.map { it as Int }, more as? String).bytes("phone").toList()
            }
            val one = yes()
            val two = if (random.nextInt(4) == 0) one else yes()
            if (one == two) same += 1
            assertEquals(one == two, bytes(one) == bytes(two))
        }
        assertTrue("$same", same > 100)
    }
}
