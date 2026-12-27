package app.score.companion

import android.os.Handler
import android.os.Looper
import android.view.FrameMetrics
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.inputmethod.EditorInfo
import androidx.activity.ComponentActivity
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.TextRange
import app.score.companion.core.note.Kind
import app.score.companion.core.note.Piece
import app.score.companion.core.note.piecesOf
import app.score.companion.ui.Type
import kotlinx.coroutines.delay

// For the time that one letter takes on an emulator or a phone: put `Measure` into a page of a test build. The JVM tests don’t run it.

private fun composeView(view: View): View? =
    if (view.javaClass.simpleName == "AndroidComposeView" || view.onCheckIsTextEditor()) view else (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { composeView(group.getChildAt(it)) } }

/** What the thread of the screen worked for each frame, in nanoseconds. */
fun hearFrames(window: Window, hear: (Long) -> Unit) = Window.OnFrameMetricsAvailableListener { _, m, _ ->
    hear(listOf(FrameMetrics.INPUT_HANDLING_DURATION, FrameMetrics.ANIMATION_DURATION, FrameMetrics.LAYOUT_MEASURE_DURATION, FrameMetrics.DRAW_DURATION).sumOf(m::getMetric))
}.also { window.addOnFrameMetricsAvailableListener(it, Handler(Looper.getMainLooper())) }

fun List<Double>.told() = sorted().let { "median %.1f p95 %.1f max %.1f of %d".format(it[it.size / 2], it[(it.size * 95) / 100], it.last(), it.size) }

/** The first full stretch from the middle on. */
fun middle(pieces: List<Piece>) = (pieces.size / 2..pieces.lastIndex).firstOrNull { pieces[it].run { kind == Kind.STRETCH && to - from > 1_500 } } ?: pieces.lastIndex

/** What the thread of the screen works for one letter, from the keyboard's word to the finished drawing list; drawing itself is the graphics chip's, which an emulator has none of. */
@Composable
fun Measure(activity: ComponentActivity, what: String, began: Long, list: LazyListState?, begin: () -> Unit) = LaunchedEffect(Unit) {
    withFrameNanos { }
    withFrameNanos { }
    println("NOTE $what open ${(System.nanoTime() - began) / 1_000_000} ms")
    delay(3_000)
    var work = 0L
    val hears = hearFrames(activity.window) { work += it }
    begin()
    delay(3_000)
    val keyboard = composeView(activity.window.decorView)?.onCreateInputConnection(EditorInfo()) ?: return@LaunchedEffect println("NOTE $what has no field")
    val all = mutableListOf<Double>()
    repeat(260) { n ->
        work = 0
        val from = System.nanoTime()
        if (n % 6 == 5) keyboard.commitText("words ", 1) else keyboard.setComposingText("words".take(n % 6 + 1), 1)
        val said = System.nanoTime() - from
        delay(250)
        // The first ones warm the code up.
        if (n >= 60) all += (said + work) / 1e6
    }
    println("NOTE $what letter ${all.told()}")
    if (list != null) {
        all.clear()
        activity.currentFocus?.clearFocus()
        list.scrollToItem(0)
        repeat(60) { work = 0; list.scrollBy(1_500f); delay(400); all += work / 1e6 }
        println("NOTE $what screen ${all.told()}")
    }
    activity.window.removeOnFrameMetricsAvailableListener(hears)
    println("NOTE $what end")
}

/** The same text in one plain field: `plain-one` only the stretch, `plain-all` the whole note. */
@Composable
fun PlainPage(activity: ComponentActivity, what: String, began: Long) {
    val text = remember { longNote().let { all -> if (what == "plain-all") all else piecesOf(all).let { it[middle(it)].run { all.substring(from, to) } } } }
    val state = remember { TextFieldState(text, TextRange(1_000)) }
    val requester = remember { FocusRequester() }
    BasicTextField(state, Modifier.safeDrawingPadding().focusRequester(requester), textStyle = Type.input, scrollState = rememberScrollState())
    Measure(activity, what, began, null) { requester.requestFocus() }
}