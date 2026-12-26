package app.score.companion.core.answer

import app.score.companion.core.api.Approval

/**
 * How far the person has read one card, and what they have ticked. A yes comes out of it only when every piece of the very card that is
 * answered was on the screen to its end. It holds for one digest: a card that changed is read anew.
 */
data class Review(
    val id: String,
    val digest: String,
    /** The pieces: first the head with the command and the lines, then each call, and last what a server is told. */
    val pieces: Int,
    val seen: Set<Int> = emptySet(),
    /** The calls that wait, all ticked at first, as on the web. */
    val ticked: Set<Int> = emptySet(),
    /** It is another card than the one the person had begun to read. */
    val isChanged: Boolean = false,
) {
    val isRead: Boolean get() = seen.size == pieces

    fun saw(piece: Int): Review = if (piece !in 0..<pieces || piece in seen) this else copy(seen = seen + piece)

    fun tick(card: Approval, n: Int, on: Boolean): Review =
        if (card.id != id || card.digest != digest || card.list?.calls?.any { it.n == n && it.open } != true) this
        else copy(ticked = if (on) ticked + n else ticked - n)

    /** Null: this can't be answered with a yes now. */
    fun yes(card: Approval): Yes? {
        if (card.id != id || card.digest != digest || !isRead || whyNotHere(card) != null) return null
        if (card.list == null) return Yes(id, digest, null)
        return ticked.sorted().takeIf { it.isNotEmpty() }?.let { Yes(id, digest, it) }
    }

    companion object {
        fun piecesOf(card: Approval): Int = 1 + (card.list?.let { it.calls.size + (if (it.yes == null) 0 else 1) } ?: 0)

        /** The same reading goes on while the card is the same. */
        fun of(card: Approval, before: Review? = null): Review = when {
            before != null && before.id == card.id && before.digest == card.digest -> before
            else -> Review(
                card.id, card.digest, piecesOf(card),
                ticked = card.list?.calls?.filter { it.open }?.mapTo(LinkedHashSet()) { it.n }.orEmpty(),
                isChanged = before != null && before.id == card.id,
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
