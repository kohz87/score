package app.score.companion.core.talk

import app.score.companion.core.api.Changed
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.StreamHello
import app.score.companion.core.api.Written
import app.score.companion.core.api.scoreJson
import app.score.companion.core.net.Door
import app.score.companion.core.net.Frame
import app.score.companion.core.net.Hearing
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Told
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** What Score told, in the app's words. */
sealed interface News {
    /** Something may be missing: whatever is shown has to be read again. */
    data object Anew : News

    /** A piece of a reply. */
    data class Piece(val seq: Long, val written: Written) : News

    /** Read this again; the words are those of docs/APP-API.md. */
    data class Moved(val what: String, val id: String?) : News
}

/**
 * Listens until the connection ends. `from` is the mark that came last; without it Score tells what happens from now on, and `Anew` first.
 * `take` gets what belongs together with the mark behind it, one after the other and as it comes. Whoever takes it in keeps the mark with it,
 * so that what was told and never taken in is told again.
 */
suspend fun Door.listen(from: Mark?, opened: () -> Unit, take: suspend (List<News>, Mark) -> Unit): Told<Unit> = coroutineScope {
    // The connection has a thread of its own, which waits for nobody.
    val told = Channel<Pair<List<News>, Mark>>(Channel.UNLIMITED)
    val taking = launch { for ((news, mark) in told) take(news, mark) }
    val reader = Reader(from)
    val end = follow(ScoreApi.stream(from), opened) { line -> reader.line(line)?.let(told::trySend) }
    told.close()
    taking.join()
    end
}

private class Reader(private var mark: Mark?) {
    private val hearing = Hearing()

    fun line(line: String): Pair<List<News>, Mark>? {
        val heard = hearing.line(line) ?: return null
        val news = mutableListOf<News>()
        for (frame in heard.frames) {
            if (frame.event == "hello") {
                val hello = frame.read<StreamHello>() ?: continue
                if (mark?.epoch != hello.epoch) {
                    mark = Mark(hello.epoch, hello.seq)
                    news += News.Anew
                }
            } else newsOf(frame, heard.upTo ?: continue)?.let(news::add)
        }
        // Nothing counts before Score has said which history its numbers belong to.
        val now = mark?.let { Mark(it.epoch, heard.upTo ?: it.seq) } ?: return null
        mark = now
        return if (news.isEmpty() && heard.upTo == null) null else news to now
    }
}

private fun newsOf(frame: Frame, seq: Long): News? = when (frame.event) {
    "text" -> frame.read<Written>()?.let { News.Piece(seq, it) } ?: News.Anew
    "changed" -> frame.read<Changed>()?.let { News.Moved(it.what, it.id) } ?: News.Anew
    "reset" -> News.Anew
    // Notices are for the pocket (A3), and a newer Score may have more words.
    else -> null
}

private inline fun <reified T> Frame.read(): T? = try {
    scoreJson.decodeFromString<T>(data)
} catch (_: IllegalArgumentException) {
    null
}
