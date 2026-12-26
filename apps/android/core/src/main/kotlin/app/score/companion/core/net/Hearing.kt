package app.score.companion.core.net

/** One line of the stream's meaning: `event` with its JSON. */
data class Frame(val event: String, val data: String)

/** All that Score said of one thing, whole. `upTo`: with it everything up to this number is known. */
data class Heard(val upTo: Long?, val frames: List<Frame>)

/** Where the phone stopped listening. The number means something only together with the history it belongs to. */
data class Mark(val epoch: String, val seq: Long)

/**
 * Reads the lines of the stream (docs/APP-API.md). An event without a number belongs to the one after it, so nothing is told before the
 * number is there: when the connection breaks in between, the phone asks for all of it again and nothing counts twice. For each connection a new one.
 */
class Hearing {
    private var id: Long? = null
    private var event = ""
    private var data: String? = null
    private val waiting = mutableListOf<Frame>()

    /** Null: not yet a whole thing. */
    fun line(line: String): Heard? {
        if (line.isNotEmpty()) {
            field(line)
            return null
        }
        val (at, frame) = id to data?.let { Frame(event, it) }
        id = null
        event = ""
        data = null
        if (frame != null) waiting += frame
        // The first words of a connection have no number and wait for none.
        if (at == null && frame?.event != "hello") return null
        return Heard(at, waiting.toList()).also { waiting.clear() }
    }

    private fun field(line: String) {
        val name = line.substringBefore(':')
        val value = line.substringAfter(':', "").removePrefix(" ")
        when (name) {
            "id" -> id = value.toLongOrNull()?.takeIf { it >= 0 }
            "event" -> event = value
            "data" -> data = data?.let { "$it\n$value" } ?: value
            // An empty name is a comment: a sign of life.
        }
    }
}
