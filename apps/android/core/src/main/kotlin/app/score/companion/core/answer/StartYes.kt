package app.score.companion.core.answer

import app.score.companion.core.api.StartCard
import app.score.companion.core.api.inSentence
import app.score.companion.core.api.instant
import app.score.companion.core.api.timeWords
import app.score.companion.core.link.sha256
import java.time.LocalDateTime
import java.time.ZoneId

// The finger's yes to work that waits for a Start (decision 230). The other side of this file is apps/server/src/phone/proofs.ts.

/** Made from what stands on the screen, never from the digest that came with it. */
fun startDigestOf(card: StartCard): String = hex(sha256(canonicalOf("score start card v1", buildList {
    card.run { addAll(listOf(id, key, title, agentId, agentName, maybe(chatName), changedAt, kind, why, maybe(at), maybe(late), rule)) }
    add("${card.after.size}"); addAll(card.after)
    add("${card.folders.size}"); addAll(card.folders)
    add("${card.parts.size}")
    for (part in card.parts) part.run { addAll(listOf(kind, maybe(from), lead, text, if (quoted) "1" else "0", if (outside) "1" else "0")) }
})))

/** A yes to this card on this phone. `now`: without the time or the tasks it waits for. */
class StartYes(val taskId: String, val digest: String, val now: Boolean) {
    fun bytes(phoneId: String): ByteArray = canonicalOf("score start tasks v1", listOf(phoneId, if (now) "1" else "0", "1", taskId, digest))
}

/** The buttons under it, as on Score's own page: with a time still to come, or tasks it waits for, the person chooses between those and now. */
fun startButtons(card: StartCard, now: LocalDateTime, zone: ZoneId): List<Pair<Boolean, String>> {
    val to = card.at?.let(::instant)?.takeIf { it > now.atZone(zone).toInstant() }
    if (to == null && card.after.isEmpty()) return listOf(false to "Start")
    val label = if (to != null && card.after.isEmpty()) "Start ${inSentence(timeWords(to, now, zone))}" else "Start"
    return listOf(false to label, true to "Start now")
}

private const val ELSEWHERE = "This phone can’t show all of it as it is. Read it and start it in Score on the web."

/** Why this phone may not start it, as a sentence for the person; null: it may, after it was read. */
fun whyNotStarted(card: StartCard): String? = when {
    card.onlyInScore != null -> card.onlyInScore
    startDigestOf(card) != card.digest || card.kind !in listOf("start", "late") || card.rule !in listOf("done", "ended") -> ELSEWHERE
    card.run { listOf(title, agentName, chatName.orEmpty(), why, key) + after + folders + parts.flatMap { listOf(it.from.orEmpty(), it.lead, it.text) } }.any(::hasDisguise) -> ELSEWHERE
    else -> null
}

/**
 * How far the person has read one card: the head, then each part. As with an approval (`Review.kt`), a yes comes out of it only when every
 * line of the very card stood on the screen, in whatever order, and a card that changed is read anew.
 */
data class StartReview(val taskId: String, val digest: String, val pieces: Int, val read: Map<Int, Read> = emptyMap(), val isChanged: Boolean = false) {
    val isRead: Boolean get() = read.isWhole(pieces)

    fun saw(now: Glimpse): StartReview {
        if (now.digest != digest || now.piece !in 0..<pieces) return this
        val after = read.and(now)
        return if (after === read) this else copy(read = after)
    }

    /** Null: this can't be started now. */
    fun yes(card: StartCard, now: Boolean): StartYes? =
        if (card.id != taskId || card.digest != digest || !isRead || whyNotStarted(card) != null) null else StartYes(taskId, digest, now)

    companion object {
        fun of(card: StartCard, before: StartReview? = null): StartReview = when {
            before != null && before.taskId == card.id && before.digest == card.digest -> before
            else -> StartReview(card.id, card.digest, 1 + card.parts.size, isChanged = before != null && before.taskId == card.id)
        }
    }
}
