package app.score.companion.ui.screen

import android.content.pm.ActivityInfo
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.score.companion.core.api.lineOf
import app.score.companion.core.screen.Spot
import app.score.companion.core.screen.Zoom
import app.score.companion.model.Inside
import app.score.companion.model.Watched
import app.score.companion.ui.Button
import app.score.companion.ui.Nav
import app.score.companion.ui.Presses
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.Type
import app.score.companion.ui.colors

private val GROUND = Color(0xFF07080B)

/** `.wide`: the picture as large as the phone, which is asked to lie on its side. One that doesn't, such as a tablet, has the buttons under it. */
@Composable
fun WideScreen(agentId: String, inside: Inside, presses: Presses, nav: Nav) {
    val activity = LocalActivity.current
    DisposableEffect(activity) {
        val before = activity?.requestedOrientation ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        // The bars of Android come back with a swipe, and by themselves when the person leaves.
        val bars = activity?.window?.let { WindowCompat.getInsetsController(it, it.decorView) }
        bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            activity?.requestedOrientation = before
            bars?.show(WindowInsetsCompat.Type.systemBars())
        }
    }
    ScoreLook(isDark = true) {
        BoxWithConstraints(Modifier.fillMaxSize().background(GROUND).windowInsetsPadding(WindowInsets.safeDrawing).padding(8.dp), Alignment.Center) {
            val isWide = maxWidth > maxHeight
            val side = 104.dp * LocalDensity.current.fontScale.coerceIn(1f, 1.4f)
            val picture: @Composable (Modifier) -> Unit = { Picture(agentId, inside, presses, nav, it) }
            if (isWide) Row(Modifier.fillMaxSize(), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                Button("Back", nav::back, Modifier.width(side))
                Box(Modifier.weight(1f).fillMaxHeight(), Alignment.Center) { picture(Modifier) }
                Column(Modifier.width(side), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) { Beside(agentId, presses, nav) }
            } else Column(Modifier.fillMaxSize(), Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) {
                Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) { picture(Modifier) }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Button("Back", nav::back, Modifier.weight(1f))
                    Column(Modifier.weight(1f), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) { Beside(agentId, presses, nav) }
                }
            }
        }
    }
}

@Composable
private fun Picture(agentId: String, inside: Inside, presses: Presses, nav: Nav, modifier: Modifier) {
    var zoom by remember { mutableStateOf(Zoom.WHOLE) }
    val now = presses.watched(agentId)
    val words = now.detail?.why?.let { lineOf(it, 300) } ?: if (now.detail == null) "Asking Score…" else null
    LivePicture(agentId, inside, presses, modifier.zooming(zoom, now.picture != null) { zoom = it }, Spot.LARGE, nav.coversScreen(), round = 0.dp, zoom = zoom, words = words)
}

@Composable
private fun Beside(agentId: String, presses: Presses, nav: Nav) {
    val now = presses.watched(agentId)
    val run = now.detail?.run
    when {
        now.isPaused -> Button("Go on", presses::goOn)
        now.isStopped -> Text("Stopped", color = colors.muted, style = Type.body, textAlign = TextAlign.Center)
        else -> LiveMark(now)
    }
    if (now.isMetered && now.mark == Watched.Mark.LIVE) Text("Slower on mobile data", color = colors.muted, style = Type.under, textAlign = TextAlign.Center)
    if (run != null && now.detail.stop != null) StopButton(agentId, run, now, presses, nav, Modifier.fillMaxWidth())
}