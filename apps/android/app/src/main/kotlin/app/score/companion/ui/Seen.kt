package app.score.companion.ui

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.sp
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.StartReview
import app.score.companion.core.api.Approval
import app.score.companion.core.api.StartCard
import app.score.companion.model.Inside
import app.score.companion.model.noticeIdOf
import kotlin.math.ceil
import kotlin.math.floor

/** Taller than any line on a card (`Type.body`, 21.3), with some room. */
private val LINE = 28.sp

/** What was laid out last, for a moment when nothing moves and it still has to be told. */
private class Last { var glimpse: Glimpse? = null }

/**
 * A piece of an approval. While the list still jumps to the card of a notification nothing counts: what stands there for that moment was
 * never there to be read.
 */
@Composable
fun Modifier.seen(card: Approval, piece: Int, review: Review, inside: Inside, presses: Presses): Modifier {
    val isJumping = inside.cameFor?.let { came -> inside.waiting.any { noticeIdOf(it) == came.id } } == true
    return seen(review.keyOf(piece), piece, !isJumping) { now -> if (review.saw(now) != review) presses.saw(card.id, now) }
}

/** A piece of the card of a Start. What lies under an open sheet or a banner can't be read. */
@Composable
fun Modifier.seen(card: StartCard, piece: Int, review: StartReview, isCovered: Boolean, presses: Presses): Modifier =
    seen(card.digest, piece, !isCovered) { now -> if (review.saw(now) != review) presses.sawStart(card.id, now) }

/** Tells what the screen shows of this piece, each time that changes and it counts. */
@Composable
private fun Modifier.seen(digest: String, piece: Int, counts: Boolean, onSeen: (Glimpse) -> Unit): Modifier {
    val line = with(LocalDensity.current) { ceil(LINE.toPx()).toInt() }
    val bottomBar = WindowInsets.safeDrawing.getBottom(LocalDensity.current)
    val last = remember { Last() }
    fun tell() = last.glimpse?.takeIf { counts }?.let(onSeen) ?: Unit
    SideEffect(::tell)
    return onGloballyPositioned {
        last.glimpse = glimpseOf(it, digest, piece, line, bottomBar)
        tell()
    }
}

/** What a sheet has scrolled away has no place in the window, and what lies under Android's own bar can't be read. */
private fun glimpseOf(at: LayoutCoordinates, digest: String, piece: Int, line: Int, bottomBar: Int): Glimpse {
    val (place, there) = at.positionInWindow() to at.boundsInWindow()
    val end = minOf(there.bottom, at.findRootCoordinates().run { positionInWindow().y + size.height } - bottomBar)
    val (width, height) = at.size.width to at.size.height
    val top = ceil(there.top - place.y - SLACK).toInt().coerceIn(0, height)
    val bottom = floor(end - place.y + SLACK).toInt().coerceIn(0, height)
    val isWide = there.left <= place.x + SLACK && there.right >= place.x + width - SLACK
    return Glimpse(digest, piece, top, if (isWide) maxOf(top, bottom) else top, width, height, line)
}

/** Of a pixel, for what floating numbers lose. */
private const val SLACK = 0.01f
