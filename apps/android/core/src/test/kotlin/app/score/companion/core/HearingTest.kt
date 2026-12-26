package app.score.companion.core

import app.score.companion.core.net.Frame
import app.score.companion.core.net.Hearing
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HearingTest {
    private fun heard(text: String): List<String> {
        val hearing = Hearing()
        return text.split('\n').mapNotNull(hearing::line).map { "${it.upTo}:${it.frames.joinToString(",") { f -> "${f.event}=${f.data}" }}" }
    }

    @Test
    fun `an event without a number waits for the one after it, and a number alone counts`() {
        assertEquals(listOf("null:hello={}"), heard("event: hello\ndata: {}\n\n"))
        assertEquals(listOf("7:text=1,notice=2"), heard("event: text\ndata: 1\n\nid: 7\nevent: notice\ndata: 2\n\n"))
        assertEquals(listOf("8:"), heard("id: 8\n\n"))
        assertEquals(emptyList<String>(), heard(": \n\n"))
        assertEquals(emptyList<String>(), heard("event: text\ndata: 1\n\n"))
        assertEquals(listOf("9:x=a\nb"), heard("id: 9\nevent: x\ndata: a\ndata: b\n\n"))
        assertNull(Hearing().line("id: 1"))
    }

    /** Score's log: event n is one, two or no frames with the number n; the phone goes on from the last number it was told. */
    private fun lines(random: Random, from: Long, all: Map<Long, List<Frame>>): List<String> = buildList {
        addAll(listOf("event: hello", "data: {}", ""))
        for (n in from + 1..all.size) {
            val frames = all.getValue(n)
            frames.forEachIndexed { at, frame ->
                if (at == frames.lastIndex) add("id: $n")
                addAll(listOf("event: ${frame.event}", "data: ${frame.data}", ""))
            }
            // What this phone never hears of is only counted, and only now and then.
            if (random.nextInt(4) == 0) addAll(listOf("id: $n", ""))
        }
    }

    @Test
    fun `cut off after any line, again and again, nothing is missing and nothing comes twice`() = forAll(2_000) { random ->
        val all = (1L..30).associateWith { n -> List(random.nextInt(3)) { Frame("text", "$n.$it") } }
        val told = mutableListOf<Frame>()
        var mark = 0L
        var cuts = 0
        while (true) {
            val lines = lines(random, mark, all)
            val until = if (cuts++ < 12) random.nextInt(lines.size + 1) else lines.size
            val hearing = Hearing()
            for (line in lines.take(until)) hearing.line(line)?.let { heard ->
                heard.upTo?.let { mark = it }
                told += heard.frames.filter { it.event != "hello" }
            }
            if (until == lines.size) break
        }
        assertEquals(all.values.flatten(), told)
    }
}
