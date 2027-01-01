package app.score.companion.core.answer

import app.score.companion.core.api.Approval

/**
 * What the screen showed of one piece of a card at one moment, in the pixels of that piece as it was laid out then: from `top` to `bottom`
 * of its `height`. Nothing of it on the screen: the two are the same. `line`: no line in it is taller.
 */
data class Glimpse(val digest: String, val piece: Int, val top: Int, val bottom: Int, val width: Int, val height: Int, val line: Int)

/**
 * What was seen of a piece since it was laid out like this. Two stretches become one only where they share the height of a line: each line
 * then stood whole in one of them, and none counts that was only ever there in two halves.
 */
data class Read(val width: Int, val height: Int, val stretches: List<Pair<Int, Int>> = emptyList()) {
    val isWhole: Boolean get() = stretches.any { (top, bottom) -> top == 0 && bottom == height }

    fun and(now: Glimpse): Read {
        if (isWhole || now.bottom <= now.top || stretches.any { (top, bottom) -> top <= now.top && bottom >= now.bottom }) return this
        val (joined, apart) = stretches.partition { (top, bottom) ->
            (top >= now.top && bottom <= now.bottom) || minOf(bottom, now.bottom) - maxOf(top, now.top) >= now.line
        }
        return copy(stretches = apart + (minOf(now.top, joined.minOfOrNull { it.first } ?: now.top) to maxOf(now.bottom, joined.maxOfOrNull { it.second } ?: now.bottom)))
    }
}

/** With what the screen shows now. A piece that is laid out otherwise than before (the phone was turned, the letters grew) is read anew. */
internal fun Map<Int, Read>.and(now: Glimpse): Map<Int, Read> {
    val before = this[now.piece]
    val after = (before?.takeIf { it.width == now.width && it.height == now.height } ?: Read(now.width, now.height)).and(now)
    return if (after == before) this else this + (now.piece to after)
}

/** Of so many pieces every line stood on the screen. */
internal fun Map<Int, Read>.isWhole(pieces: Int): Boolean = (0..<pieces).all { this[it]?.isWhole == true }

/**
 * How far the person has read one card, and what they have ticked. A yes comes out of it only when all of the very card that is answered
 * was on the screen, from the first line to the last, in whatever order. It holds for one digest: a card that changed is read anew.
 */
data class Review(
    val id: String,
    val digest: String,
    /** The pieces: first the head with the command and the lines, then each call, and last what a server is told. */
    val pieces: Int,
    val read: Map<Int, Read> = emptyMap(),
    /** The calls that wait, all ticked at first, as on the web. */
    val ticked: Set<Int> = emptySet(),
    /** It is another card than the one the person had begun to read. */
    val isChanged: Boolean = false,
    /** What the yes for the rest of the job covers: a piece of its own, after all others. Only that yes waits for it. */
    val forJob: String? = null,
) {
    val isRead: Boolean get() = read.isWhole(pieces)

    /** What a glimpse of this piece has to name: the words for the job aren't in the digest. */
    fun keyOf(piece: Int): String = if (piece == pieces) "$digest $forJob" else digest

    fun saw(now: Glimpse): Review {
        if (now.piece !in 0..(if (forJob == null) pieces - 1 else pieces) || now.digest != keyOf(now.piece)) return this
        val after = read.and(now)
        return if (after === read) this else copy(read = after)
    }

    fun tick(card: Approval, n: Int, on: Boolean): Review =
        if (card.id != id || card.digest != digest || card.list?.calls?.any { it.n == n && it.open } != true) this
        else copy(ticked = if (on) ticked + n else ticked - n)

    /** Null: this can't be answered with a yes now. */
    fun yes(card: Approval): Yes? {
        if (card.id != id || card.digest != digest || !isRead || whyNotHere(card) != null) return null
        if (card.list == null) return Yes(id, digest, null)
        return ticked.sorted().takeIf { it.isNotEmpty() }?.let { Yes(id, digest, it) }
    }

    /** The same for the rest of the job: what that covers was read too. */
    fun yesForJob(card: Approval): Yes? {
        val covers = jobWords(card)?.takeIf { it == forJob && read[pieces]?.isWhole == true }
        return if (covers == null || yes(card) == null) null else Yes(id, digest, null, covers)
    }

    companion object {
        fun piecesOf(card: Approval): Int = 1 + (card.list?.let { it.calls.size + (if (it.yes == null) 0 else 1) } ?: 0)

        /** The same reading goes on while the card is the same. Of other words for the job only those are read anew. */
        fun of(card: Approval, before: Review? = null): Review = when {
            before != null && before.id == card.id && before.digest == card.digest ->
                if (before.forJob == card.forJob) before else before.copy(forJob = card.forJob, read = before.read - before.pieces)
            else -> Review(
                card.id, card.digest, piecesOf(card),
                ticked = card.list?.calls?.filter { it.open }?.mapTo(LinkedHashSet()) { it.n }.orEmpty(),
                isChanged = before != null && before.id == card.id, forJob = card.forJob,
            )
        }

        /** For what waits now. What isn't there any more was read for nothing. */
        fun all(cards: List<Approval>, before: Map<String, Review>): Map<String, Review> = cards.associate { it.id to of(it, before[it.id]) }
    }
}

/** What was seen keeps its place while the person is at the list, and what is new comes after it: `needs-order.ts` of the web. */
fun keptOrder(before: List<String>, now: List<String>): List<String> {
    val (here, known) = now.toSet() to before.toSet()
    return before.filter { it in here } + now.filter { it !in known }
}
