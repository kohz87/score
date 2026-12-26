package app.score.companion.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.IntSize

// A chat stands with its newest words at the bottom (`reverseLayout`). Whoever is there stays there while more is written; whoever
// reads further up keeps the line they read.

/** As good as at the end: less than this is a finger that didn't lie still. */
private const val STILL = 12

/** Not only the first line of the list, but its end: the newest message can be longer than the screen. */
val LazyListState.isAtEnd: Boolean get() = firstVisibleItemIndex == 0 && firstVisibleItemScrollOffset <= STILL

/** `newest`: what stands last. When something new comes behind it, the list would hold on to the old one. */
@Composable
fun LazyListState.Follow(newest: String?) {
    val last = remember { arrayOf(newest) }
    // Before the new line is measured, so this is still where the person was.
    SideEffect {
        if (last[0] != newest && isAtEnd) requestScrollToItem(0)
        last[0] = newest
    }
}

/** The list measures from the bottom, so a line that grows would push up what stands above its end. It is moved back before it is drawn. */
fun Modifier.keepingPlace(list: LazyListState, key: Any): Modifier = composed {
    val before = remember(key) { arrayOf(IntSize.Zero) }
    onGloballyPositioned {
        val (was, now) = before[0] to it.size
        before[0] = now
        val isLowest = list.layoutInfo.visibleItemsInfo.firstOrNull()?.key == key
        if (was.width == now.width && was.height > 0 && now.height > was.height && isLowest && !list.isAtEnd) list.dispatchRawDelta((now.height - was.height).toFloat())
    }
}
