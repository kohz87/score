package app.score.companion.ui.screen

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.screen.Spot
import app.score.companion.core.screen.Zoom
import app.score.companion.model.Inside
import app.score.companion.model.Watched
import app.score.companion.ui.Quiet
import app.score.companion.ui.ScreenPresses
import app.score.companion.ui.Type
import app.score.companion.ui.clock
import app.score.companion.ui.colors
import app.score.companion.ui.nameOf
import kotlin.math.abs

/** The shape of a desk that hasn't said its own yet. */
private const val DESK = 1.6f

internal fun screenOf(agentId: String, inside: Inside) = "${nameOf(inside.agents[agentId])}’s screen"

/** It is asked for only while a part of it lies open on the phone. `isCovered`: something else lies over it. */
@Composable
internal fun Modifier.watching(agentId: String, spot: Spot, isCovered: Boolean, presses: ScreenPresses): Modifier {
    val who = remember { Any() }
    var isOpen by remember { mutableStateOf(false) }
    val isSeen = isOpen && !isCovered
    DisposableEffect(agentId, spot, isSeen) {
        presses.watch(who, agentId, spot, isSeen)
        onDispose { }
    }
    DisposableEffect(who) { onDispose { presses.unwatch(who) } }
    return onGloballyPositioned { at -> isOpen = at.isAttached && at.boundsInWindow().run { width > 0 && height > 0 } }
}

/** What TalkBack says of it. */
private fun Watched.says(agentId: String, inside: Inside): String {
    val now = if (mark == Watched.Mark.LIVE) "Live picture" else "Picture"
    return listOfNotNull("$now of ${screenOf(agentId, inside)}.", detail?.step?.let { "${lineOf(it, 200)}." }).joinToString(" ")
}

/** `.pic`: the last picture, and in its place why there is none. `zoom`: how much of it is shown. */
@Composable
internal fun LivePicture(
    agentId: String, inside: Inside, presses: ScreenPresses, modifier: Modifier, spot: Spot, isCovered: Boolean, round: Dp = 14.dp, zoom: Zoom = Zoom.WHOLE, words: String? = null,
) {
    val now = presses.watched(agentId)
    val shape = RoundedCornerShape(round)
    val picture = now.picture
    val ratio = picture?.run { width.toFloat() / height } ?: now.detail?.run { if (width != null && height != null) width!!.toFloat() / height!! else null } ?: DESK
    Box(
        modifier.aspectRatio(ratio.coerceIn(.5f, 4f)).watching(agentId, spot, isCovered, presses).clip(shape).background(colors.raised).border(1.dp, colors.line, shape),
        Alignment.Center,
    ) {
        if (picture != null) Image(
            remember(picture) { picture.asImageBitmap() }, now.says(agentId, inside),
            Modifier.fillMaxSize().graphicsLayer {
                transformOrigin = TransformOrigin(0f, 0f)
                scaleX = zoom.scale
                scaleY = zoom.scale
                translationX = -zoom.x * size.width
                translationY = -zoom.y * size.height
            },
            contentScale = ContentScale.FillBounds,
        ) else if (words != null) Text(words, Modifier.padding(16.dp), color = colors.muted, style = Type.muted, textAlign = TextAlign.Center)
    }
}

/** A press makes it large there and small again; two fingers do it by themselves. One finger moves only what is large, else the page scrolls. */
@Composable
internal fun Modifier.zooming(zoom: Zoom, isThere: Boolean, onZoom: (Zoom) -> Unit): Modifier {
    if (!isThere) return this
    val (now, set) = rememberUpdatedState(zoom) to rememberUpdatedState(onZoom)
    return semantics {
        role = Role.Button
        onClick(if (zoom.isOn) "Show the whole screen" else "Zoom in") { set.value(now.value.pressed(.5f, .5f)); true }
    }
        .pointerInput(Unit) { detectTapGestures { set.value(now.value.pressed(it.x / size.width, it.y / size.height)) } }
        .pointerInput(Unit) { moving({ now.value }) { set.value(it) } }
}

private suspend fun PointerInputScope.moving(now: () -> Zoom, set: (Zoom) -> Unit) = awaitEachGesture {
    awaitFirstDown(requireUnconsumed = false)
    var gone = Offset.Zero
    var by = 1f
    var isMoving = false
    do {
        val event = awaitPointerEvent()
        val fingers = event.changes.count { it.pressed }
        val (pan, zoom) = event.calculatePan() to event.calculateZoom()
        gone += pan
        by *= zoom
        if (!isMoving) isMoving = (fingers > 1 && abs(by - 1) * size.width > viewConfiguration.touchSlop) || ((fingers > 1 || now().isOn) && gone.getDistance() > viewConfiguration.touchSlop)
        if (isMoving) {
            val at = event.calculateCentroid(useCurrent = false).takeIf { it != Offset.Unspecified } ?: Offset.Zero
            val before = now()
            val after = before.pinched(zoom, at.x / size.width, at.y / size.height).dragged(pan.x / size.width, pan.y / size.height)
            if (after != before) set(after)
            event.changes.forEach { if (it.positionChanged()) it.consume() }
        }
    } while (event.changes.any { it.pressed })
}

/** `.live`, and what stands in its place when Score hasn't answered for a while. */
@Composable
internal fun LiveMark(now: Watched) = when (now.mark) {
    Watched.Mark.LIVE -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(colors.ok))
        Text("Live", color = colors.ok, style = Type.under.copy(fontWeight = FontWeight.SemiBold))
    }
    Watched.Mark.LATE -> Quiet(now.at?.let { "Not live, ${clock(it)}" } ?: "Not live")
    Watched.Mark.NONE -> Unit
}
