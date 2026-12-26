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
import app.score.companion.core.api.Approval
import app.score.companion.model.Inside
import app.score.companion.model.noticeIdOf
import kotlin.math.ceil
import kotlin.math.floor

/** Taller than any line on a card (`Type.body`, 21.3), with some room. */
private val LINE = 28.sp

/** What was laid out last, for a moment when nothing moves and it still has to be told. */
private class Last { var glimpse: Glimpse? = null }

/**
 * Tells what the screen shows of this piece, each time that changes. While the list still jumps to the card of a notification nothing
 * counts: what stands there for that moment was never there to be read.
 */
@Composable
fun Modifier.seen(card: Approval, piece: Int, review: Review, inside: Inside, presses: Presses): Modifier {
    val line = with(LocalDensity.current) { ceil(LINE.toPx()).toInt() }
    val bottomBar = WindowInsets.safeDrawing.getBottom(LocalDensity.current)
    val last = remember { Last() }
    val isJumping = inside.cameFor?.let { came -> inside.waiting.any { noticeIdOf(it) == came.id } } == true
    fun tell() {
        val now = last.glimpse ?: return
        if (!isJumping && review.saw(now) != review) presses.saw(card.id, now)
    }
    SideEffect(::tell)
    return onGloballyPositioned {
        last.glimpse = glimpseOf(it, card.digest, piece, line, bottomBar)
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
