package app.score.companion.core

import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.Written
import app.score.companion.core.talk.Talk
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val AT = "2026-12-26T10:00:00Z"

class TalkTest {
    /** Score's side: a log of what happens, and pages of how it is. */
    private class Score(private val random: Random) {
        val messages = mutableListOf<Message>()
        val log = mutableListOf<Written?>()
        val seq get() = log.size.toLong()

        fun happen() {
            val writing = messages.indices.filter { messages[it].writing }
            when {
                writing.isEmpty() || random.nextInt(6) == 0 -> messages.add(Message("m${messages.size}", "lead", AT, random.nextInt(4) > 0, if (random.nextBoolean()) listOf(StepsPart(1)) else emptyList()))
                    .also { log += null }
                random.nextInt(5) == 0 -> random.one(writing).let { messages[it] = messages[it].run { Message(id, agentId, at, false, parts) } }.also { log += null }
                else -> random.one(writing).let {
                    val append = "${log.size} "
                    log += Written("c", messages[it].id, append)
                    messages[it] = messages[it].plus(append)
                }
            }
        }

        fun page(size: Int, before: String?): Messages {
            val end = before?.toInt() ?: messages.size
            val from = maxOf(0, end - size)
            return Messages(messages.subList(from, end).reversed(), if (from == 0) null else "$from", seq)
        }
    }

    private fun textOf(message: Message) = message.parts.filterIsInstance<TextPart>().joinToString("|") { it.text }
    private fun List<Message>.all() = map { "${it.id} ${it.writing} ${it.parts.size} ${textOf(it)}" }

    /** Pages and pieces come late and in any mixture. After each change that has no text, the phone reads the newest page, as in the app. */
    @Test
    fun `however pages and pieces come in, no word is twice or in another place, and in the end all is as in Score`() = forAll(3_000) { random ->
        val score = Score(random)
        var talk = Talk()
        var heard = 0
        var wantsPage = true
        /** On its way: the page, and what was asked for. */
        var newest: Messages? = null
        var older: Pair<Messages, String>? = null
        val size = 1 + random.nextInt(5)

        fun hear() {
            val written = score.log[heard++]
            if (written == null) wantsPage = true
            else talk.written(heard.toLong(), written).let { (now, isKnown) -> talk = now; if (!isKnown) wantsPage = true }
        }

        fun check() = talk.items.forEach { shown ->
            val real = score.messages.single { it.id == shown.id }
            assertTrue("${textOf(shown)} of ${textOf(real)}", textOf(real).startsWith(textOf(shown)))
        }
        repeat(random.nextInt(8)) { score.happen() }
        heard = score.log.size
        repeat(60) {
            when (random.nextInt(8)) {
                in 0..2 -> score.happen()
                3, 4 -> if (heard < score.log.size) hear()
                5 -> if (newest == null && wantsPage) { newest = score.page(size, null); wantsPage = false } else newest?.let { talk = talk.newest(it); newest = null }
                6 -> older = older ?: talk.before?.let { score.page(size, it) to it }
                7 -> older?.let { (page, asked) -> talk = talk.older(page, asked); older = null }
            }
            check()
        }
        while (heard < score.log.size) hear()
        newest?.let { talk = talk.newest(it) }
        talk = talk.newest(score.page(size, null))
        check()
        while (talk.before != null) talk = talk.before!!.let { talk.older(score.page(size, it), it) }
        assertEquals(score.messages.all(), talk.items.all())
    }

    @Test
    fun `a page that comes too late changes nothing, and one that doesn't join replaces all`() {
        fun message(id: String) = Message(id, null, AT, false, listOf(TextPart(id)))
        val talk = Talk().newest(Messages(listOf(message("c"), message("b")), "x", 10)).older(Messages(listOf(message("a")), null, 10), "x")
        assertEquals(listOf("a", "b", "c"), talk.items.map { it.id })
        assertEquals(talk, talk.newest(Messages(emptyList(), null, 9)))
        assertEquals(talk, talk.older(Messages(listOf(message("0")), null, 10), "x"))
        assertEquals(listOf("a", "b", "c", "d"), talk.newest(Messages(listOf(message("d"), message("c"), message("b")), "x", 11)).items.map { it.id })
        val far = talk.newest(Messages(listOf(message("z"), message("y")), "w", 12))
        assertEquals(listOf("y", "z"), far.items.map { it.id })
        assertEquals("w", far.before)
    }
}
