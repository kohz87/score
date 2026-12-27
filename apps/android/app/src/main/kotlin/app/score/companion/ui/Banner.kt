package app.score.companion.ui

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Approval
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.Question
import app.score.companion.core.api.UnknownWaiting
import app.score.companion.core.api.WaitingItem
import app.score.companion.core.api.lineOf
import app.score.companion.model.Inside
import app.score.companion.model.noticeIdOf
import app.score.companion.told.SOMETHING_WAITS
import kotlinx.coroutines.delay

/** So long a banner stays by itself. Whoever told Android that they need more time gets it. */
const val BANNER_MS = 8_000L

/** The field in which the person types, as far as it is on the screen. */
@Stable
class Typing {
    private var field: Any? = null
    var place by mutableStateOf<Rect?>(null)
        private set

    fun at(field: Any, place: Rect) {
        this.field = field
        this.place = place.takeUnless { it.isEmpty }
    }

    fun left(field: Any) {
        if (this.field !== field) return
        this.field = null
        place = null
    }
}

val LocalTyping = staticCompositionLocalOf { Typing() }

/** On every field: says where it stands while somebody types in it. */
@Composable
fun Modifier.typedIn(): Modifier {
    val typing = LocalTyping.current
    val field = remember { object { var isFocused = false; var place = Rect.Zero } }
    DisposableEffect(typing) { onDispose { typing.left(field) } }
    return onFocusChanged {
        field.isFocused = it.isFocused
        if (it.isFocused) typing.at(field, field.place) else typing.left(field)
    }.onGloballyPositioned {
        field.place = it.boundsInRoot()
        if (field.isFocused) typing.at(field, field.place)
    }
}

/** What it is and who asks, in the words of its card in the bell; the details only when the person doesn't hide them. */
fun bannerWords(new: List<WaitingItem>, inside: Inside): Pair<String, String?> {
    val hides = inside.device?.settings?.hideDetails ?: true
    val item = new.singleOrNull() ?: return things(new.size, "new thing needs you", "new things need you") to null
    return when {
        hides -> SOMETHING_WAITS to null
        item is Approval -> lineOf(item.title) to "${lineOf(item.agentName, 60)} asks"
        item is Question -> lineOf(item.question) to "${nameOf(inside.agents[item.agentId])} asks"
        item is OtherWaiting -> lineOf(item.text) to item.task?.title?.let(::lineOf)
        else -> { check(item is UnknownWaiting); "Something new waits" to null }
    }
}

/**
 * At the top of whatever place the person is in: something began to wait. It lies over the bar and moves nothing. No yes is given here.
 * While somebody types it is one line above their field, and where there is no room for that it waits until they are done.
 */
@Composable
fun Banner(inside: Inside, presses: Presses, nav: Nav) {
    val isInBell = nav.sheet == SheetKind.NEEDS
    // They stand in the bell, before the person's eyes.
    LaunchedEffect(isInBell, inside.fresh) { if (isInBell && inside.fresh.isNotEmpty()) presses.sawNew() }
    val new = inside.arrived
    // The bell would take the place of an open sheet, and with it what was chosen or written there.
    val look = if (nav.sheet == null && new.isNotEmpty()) ({ presses.look(noticeIdOf(new.first())) }) else null
    BoxWithConstraints(Modifier.fillMaxSize(), Alignment.TopCenter) {
        val density = LocalDensity.current
        val top = with(density) { WindowInsets.safeDrawing.getTop(density).toDp() }
        val field = LocalTyping.current.place?.let { with(density) { it.top.toDp() } }
        val room = (field ?: maxHeight) - top - 8.dp
        val isLow = maxHeight < 480.dp || room < 100.dp + 60.dp * density.fontScale
        val isShown = new.isNotEmpty() && !isInBell && room >= 64.dp
        // Once for TalkBack: it reads this aloud when the words change. When one of several is answered they change too, and that is no news.
        val (what, who) = if (isShown) bannerWords(new, inside) else "" to null
        val told = rememberSaveable { arrayListOf<String>() }
        val ids = if (isShown || inside.fresh.isEmpty()) inside.fresh else null
        val isNews = remember(ids) { ids != null && ids.any { it !in told }.also { told.clear(); told += ids } }
        Box(
            Modifier.fillMaxWidth().heightIn(min = 1.dp).semantics {
                contentDescription = listOfNotNull(what, who).joinToString(". ")
                if (isNews || !isShown) liveRegion = LiveRegionMode.Polite
            },
            Alignment.TopCenter,
        ) { if (isShown) Told(what, who, isLow, look, presses::sawNew) }
        if (isShown) {
            val asks = LocalAccessibilityManager.current
            LaunchedEffect(inside.fresh) {
                delay(asks?.calculateRecommendedTimeoutMillis(BANNER_MS, containsIcons = true, containsText = true, containsControls = true) ?: BANNER_MS)
                presses.sawNew()
            }
        }
    }
}

@Composable
private fun Told(what: String, who: String?, isLow: Boolean, onLook: (() -> Unit)?, onClose: () -> Unit) = Card(
    Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Top)).padding(horizontal = 8.dp).padding(top = 4.dp)
        .widthIn(max = 560.dp).shadow(8.dp, CardShape).pointerInput(Unit) { detectTapGestures { } },
    waits = true, PaddingValues(start = 16.dp, top = if (isLow) 3.dp else 12.dp, end = 4.dp, bottom = if (isLow) 3.dp else 12.dp),
) {
    // Large letters leave no room for the button beside the words.
    val isBeside = isLow || LocalDensity.current.fontScale < 1.3f
    // What lies around this says the words.
    val silent = Modifier.clearAndSetSemantics { }
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = if (isBeside) Alignment.CenterVertically else Alignment.Top) {
        Column(Modifier.weight(1f).then(silent).padding(top = if (isBeside) 0.dp else 4.dp)) {
            Text(if (isLow && who != null) "$what · $who" else what, style = if (isLow) Type.strong else Type.card, maxLines = if (isLow) 1 else 2, overflow = TextOverflow.Ellipsis)
            if (who != null && !isLow) Text(who, Modifier.padding(top = 2.dp), color = colors.muted, style = Type.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (isBeside && onLook != null) Button("Look", onLook, look = ButtonLook.YOU)
        SignButton(Sign.CLOSE, "Put this away", onClose)
    }
    if (!isBeside && onLook != null) Button("Look", onLook, Modifier.padding(top = 10.dp), ButtonLook.YOU)
}
