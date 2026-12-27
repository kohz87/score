package app.score.companion.ui.screen

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.screen.Spot
import app.score.companion.core.screen.Zoom
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Watched
import app.score.companion.ui.Body
import app.score.companion.ui.Button
import app.score.companion.ui.Card
import app.score.companion.ui.ConnectionStrip
import app.score.companion.ui.Nav
import app.score.companion.ui.NotRead
import app.score.companion.ui.PageBar
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignButton
import app.score.companion.ui.Small
import app.score.companion.ui.Type
import app.score.companion.ui.clock
import app.score.companion.ui.colors

/** What the sheet over it asks doesn't hide it: the person goes on looking while they decide. */
internal fun Nav.coversScreen() = sheet != null && sheet != SheetKind.STOP

private fun underOf(now: Watched): String? = now.detail?.run {
    when {
        now.isStopped -> "Stopped"
        title != null -> lineOf(title!!, 200)
        state == "off" && run == null -> "Not in use"
        else -> null
    }
}

/** One agent's screen: its picture, what it does there, the way to its chat, and Stop. */
@Composable
fun ScreenPage(agentId: String, inside: Inside, presses: Presses, nav: Nav) = Column(Modifier.fillMaxSize()) {
    val now = presses.watched(agentId)
    PageBar(screenOf(agentId, inside), nav::back, under = underOf(now)) { Box(Modifier.padding(start = 8.dp)) { LiveMark(now) } }
    Box(Modifier.weight(1f)) {
        Body {
            ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
            now.trouble?.let { NotRead(it, presses) }
            Picture(agentId, now, inside, presses, nav)
            val steps = now.detail?.steps.orEmpty()
            if (steps.isNotEmpty() || now.isStopped) StepsCard(now)
        }
    }
    Buttons(agentId, now, presses, nav)
}

@Composable
private fun Picture(agentId: String, now: Watched, inside: Inside, presses: Presses, nav: Nav) {
    var zoom by remember { mutableStateOf(Zoom.WHOLE) }
    val isThere = now.picture != null
    val words = when {
        now.detail == null -> if (now.trouble == null) "Asking Score…" else "No picture now."
        now.detail.why != null -> lineOf(now.detail.why!!, 300)
        now.detail.isLive -> "The picture is on its way…"
        now.detail.state == "starting" -> "It is being turned on…"
        else -> "Nobody works on it now."
    }
    LivePicture(
        agentId, inside, presses, Modifier.fillMaxWidth().zooming(zoom, isThere) { zoom = it }, if (zoom.isOn) Spot.LARGE else Spot.PAGE, nav.coversScreen(), zoom = zoom, words = words,
    )
    if (now.isPaused) return Button("Paused to save data. Press to go on.", presses::goOn, Modifier.fillMaxWidth().padding(vertical = 12.dp))
    if (!isThere) return Box(Modifier.padding(bottom = 12.dp))
    Row(Modifier.padding(top = 6.dp, bottom = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Quiet(
                when {
                    now.isStopped -> "The last picture before it stopped"
                    now.detail?.isLive != true -> "The last picture of this work"
                    zoom.isOn -> "Drag to move, press to zoom out"
                    else -> "Press the picture to zoom in"
                },
            )
            if (now.isMetered && now.detail?.isLive == true) Quiet("Slower on mobile data")
        }
        SignButton(Sign.FULL, "Full screen", nav::widen)
    }
}

/** So many stand there at first, or the newest one would lie below the screen. */
private const val LATELY = 6

@Composable
private fun StepsCard(now: Watched) = Card(padding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
    val detail = now.detail ?: return@Card
    var isWhole by rememberSaveable(detail.agentId) { mutableStateOf(false) }
    Text("What it does", Modifier.padding(top = 8.dp, bottom = 4.dp).semantics { heading() }, style = Type.card)
    val steps = if (isWhole) detail.steps else detail.steps.takeLast(LATELY)
    if (steps.size < detail.steps.size) Small("${detail.steps.size - steps.size} earlier", { isWhole = true }, Modifier.offset(x = (-4).dp)) // Its words at the edge, not its ground.
    for (step in steps) Step(clock(step.then), lineOf(step.words, 300), isNow = !now.isStopped && detail.run != null && step === steps.last())
    if (now.isStopped) Step(now.stoppedAt?.let(::clock).orEmpty(), "You stopped it", isNow = true)
}

/** `.stp` */
@Composable
private fun Step(time: String, words: String, isNow: Boolean) = Row(Modifier.fillMaxWidth().padding(vertical = 9.dp).semantics(mergeDescendants = true) { }, Arrangement.spacedBy(12.dp)) {
    Text(time, Modifier.widthIn(min = 44.dp).alignByBaseline(), color = colors.muted, style = Type.under.copy(fontFamily = FontFamily.Monospace), softWrap = false)
    Text(words, Modifier.weight(1f).alignByBaseline(), color = if (isNow) colors.ink else colors.muted, style = Type.body.copy(fontWeight = if (isNow) FontWeight.SemiBold else FontWeight.Normal))
}

internal fun Nav.askStop(agentId: String, run: String) = over(SheetKind.STOP, "$agentId\n$run")

@Composable
private fun Buttons(agentId: String, now: Watched, presses: Presses, nav: Nav) {
    val detail = now.detail ?: return
    val (chat, task, run) = Triple(detail.chat, detail.taskId, detail.run)
    Column(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
        if (run != null && detail.stop == null) Quiet("Stop it on the web.", Modifier.padding(horizontal = 4.dp))
        val way: (@Composable (Modifier) -> Unit)? = when {
            run == null -> { it -> Button("All screens", { nav.page(Page(PageKind.SCREENS)) }, it) }
            // Back leads to what was under this page then, as from any chat.
            chat != null -> { it -> Button("Open the chat", { nav.chatOfPage(ChatKey(chat.chatId)) }, it) }
            task != null -> { it -> Button("Open the task", { nav.task(task) }, it) }
            else -> null
        }
        OneOrTwo(way, if (run != null && detail.stop != null) { it -> StopButton(agentId, run, now, presses, nav, it, Sign.STOP) } else null)
    }
}

/** Asks first. While the work goes on after that it waits, and then offers to ask its engine once more, which is the same press. */
@Composable
internal fun StopButton(agentId: String, run: String, now: Watched, presses: Presses, nav: Nav, modifier: Modifier, sign: Sign? = null) = when {
    !now.isStopping -> Button("Stop", { nav.askStop(agentId, run) }, modifier, ink = colors.bad, sign = sign)
    now.isSlowToStop -> Button("Stop again", { presses.stopScreen(agentId, run) }, modifier, ink = colors.bad, sign = sign)
    else -> Button("Stopping…", { }, modifier, ink = colors.bad, isOn = false, sign = sign)
}

/** Beside each other and equally high; one above the other where the letters are too large for that. */
@Composable
internal fun OneOrTwo(one: (@Composable (Modifier) -> Unit)?, two: (@Composable (Modifier) -> Unit)?, modifier: Modifier = Modifier) {
    val both = listOfNotNull(one, two)
    if (LocalDensity.current.fontScale > 1.15f) return Column(modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) { both.forEach { it(Modifier.fillMaxWidth()) } }
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min), Arrangement.spacedBy(10.dp)) { both.forEach { it(Modifier.weight(1f).fillMaxHeight()) } }
}
