package app.score.companion.core

import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Road
import app.score.companion.core.net.Told
import app.score.companion.core.talk.News
import app.score.companion.core.talk.listen
import java.net.URLDecoder
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class ListeningTest {
    /** Score's stream: event n says "n" in one frame or two, and it breaks off where the test wants. */
    private class Score(val frames: List<Int>, var epoch: String, val until: () -> Int) : Road {
        override suspend fun ask(ask: Ask): Attempt = throw AssertionError()
        override fun close() = Unit
        override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt {
            opened()
            val asked = ask.query?.split('&')?.associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8") }.orEmpty()
            val lines = mutableListOf("event: hello", """data: {"epoch":"$epoch","seq":${frames.size}}""", "")
            var from = asked["since"]?.toInt() ?: frames.size
            if ("epoch" in asked && asked["epoch"] != epoch || from > frames.size) {
                from = frames.size
                lines += listOf("id: $from", "event: reset", """data: {"seq":$from}""", "")
            }
            for (n in from + 1..frames.size) repeat(frames[n - 1]) { part ->
                if (part == frames[n - 1] - 1) lines += "id: $n"
                lines += listOf("event: changed", """data: {"what":"chat","id":"$n.$part"}""", "")
            }
            lines.take(until()).forEach(hear)
            return Attempt.Answer(200, false, "")
        }
    }

    private fun Door.hear(from: Mark?, take: (List<News>, Mark) -> Unit) = runBlocking { assertEquals(Told.Good(Unit), listen(from, {}) { news, at -> take(news, at) }) }

    @Test
    fun `cut anywhere, and also when the app forgot the last of it, each thing is told once and in order`() = forAll(2_000) { random ->
        val frames = List(40) { 1 + random.nextInt(2) }
        var cuts = 0
        val score = Score(frames, "é/1") { if (cuts++ < 15) random.nextInt(60) else Int.MAX_VALUE }
        val door = Door(listOf(Address("10.0.0.1", 1)), null, { score })
        val told = mutableListOf<String>()
        var mark = Mark("é/1", 0)
        while (mark.seq < 40) {
            // The app may leave the screen with something heard and not yet taken in: its mark stays behind with it.
            val takes = random.nextInt(8)
            var n = 0
            door.hear(mark) { news, at ->
                if (cuts > 15 || n++ < takes) {
                    news.forEach { told += (it as News.Moved).id!! }
                    mark = at
                }
            }
        }
        assertEquals(frames.flatMapIndexed { n, parts -> List(parts) { "${n + 1}.$it" } }, told)
    }

    @Test
    fun `without a mark, with that of another history, and after a gap, all is read anew`() {
        val score = Score(List(5) { 1 }, "one") { Int.MAX_VALUE }
        val door = Door(listOf(Address("10.0.0.1", 1)), null, { score })
        fun all(from: Mark?) = mutableListOf<Pair<List<News>, Mark>>().also { all -> door.hear(from) { news, at -> all += news to at } }
        assertEquals(listOf(listOf(News.Anew) to Mark("one", 5)), all(null))
        assertEquals(listOf(News.Anew, News.Anew), all(Mark("other", 3)).flatMap { it.first })
        assertEquals(Mark("one", 5), all(Mark("other", 3)).last().second)
        assertEquals(listOf(listOf(News.Anew) to Mark("one", 5)), all(Mark("one", 99)))
        assertEquals(emptyList<Any>(), all(Mark("one", 5)))
    }
}
