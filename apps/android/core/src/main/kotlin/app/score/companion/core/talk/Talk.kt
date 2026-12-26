package app.score.companion.core.talk

import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.Written

/**
 * What the phone knows of one chat, oldest first. Pages and the stream arrive in any mixture; what stands here was always once so in
 * Score, and never holds a word twice: a page says up to which number it knows everything, and only what is newer is put behind it.
 */
data class Talk(
    val items: List<Message> = emptyList(),
    /** Where the older ones begin; null: these are all. */
    val before: String? = null,
    val asOf: Long = -1,
    /** For messages of an older page that were still being written: up to which number that page knew them. */
    private val olderAsOf: Map<String, Long> = emptyMap(),
    /** The last pieces, for a page that was read before them and comes after them. */
    private val since: List<Piece> = emptyList(),
) {
    data class Piece(val seq: Long, val written: Written)

    val isRead get() = asOf >= 0

    /** The newest page. Older ones stay above it when they still join. */
    fun newest(page: Messages): Talk {
        if (page.asOfSeq < asOf) return this
        val new = page.items.asReversed()
        val joins = new.firstOrNull()?.let { first -> items.indexOfFirst { it.id == first.id } } ?: -1
        val above = items.take(maxOf(joins, 0))
        // An older one that was being written may be finished by now, and only a page can say so: then all is read anew.
        val stays = above.isNotEmpty() && above.none(Message::writing)
        val base = copy(items = if (stays) above + new else new, before = if (stays) before else page.before, asOf = page.asOfSeq, olderAsOf = emptyMap())
        return since.filter { it.seq > page.asOfSeq }.fold(base, Talk::with)
    }

    /** The page before the oldest. `asked`: what was asked for; when all was read anew meanwhile, it isn't the right one any more. */
    fun older(page: Messages, asked: String): Talk {
        if (asked != before) return this
        val known = items.mapTo(HashSet()) { it.id }
        val new = page.items.asReversed().filter { it.id !in known }
        val writing = new.filter(Message::writing).associate { it.id to page.asOfSeq }
        val base = copy(items = new + items, before = page.before, olderAsOf = olderAsOf + writing)
        return since.filter { it.written.messageId in writing }.fold(base, Talk::with)
    }

    /** A piece of a reply. False: what it belongs to isn't here, or counts as finished, so the newest page has to be read. */
    fun written(seq: Long, written: Written): Pair<Talk, Boolean> {
        if (since.isNotEmpty() && seq <= since.last().seq) return this to true
        val piece = Piece(seq, written)
        val isKnown = seq <= asOf || items.any { it.id == written.messageId && it.writing }
        return copy(since = (since + piece).takeLast(LAST_PIECES)).with(piece) to isKnown
    }

    private fun with(piece: Piece): Talk {
        val id = piece.written.messageId
        if (piece.seq <= (olderAsOf[id] ?: asOf)) return this
        val at = items.indexOfLast { it.id == id }
        if (at < 0 || !items[at].writing) return this
        return copy(items = items.toMutableList().also { it[at] = it[at].plus(piece.written.append) })
    }

    private companion object {
        const val LAST_PIECES = 500
    }
}
