package app.score.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import app.score.companion.core.api.Message
import app.score.companion.core.api.lineOf
import app.score.companion.core.drawn.Inks
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.core.words.shownCode
import app.score.companion.drawn.DrawnView
import app.score.companion.model.Drawings
import app.score.companion.model.Face

/** Who made it and its title, each in a whole line. A line grows as its letters do: Android makes small ones larger by more than large ones, so a height in sp would grow too little. */
private val head: Dp @Composable get() = with(LocalDensity.current) {
    fun lineOf(style: TextStyle) = style.fontSize.toDp() * (style.lineHeight.value / style.fontSize.value)
    maxOf(52.dp, lineOf(Type.strong) + lineOf(Type.under) + 12.dp)
}
private val DrawnShape = RoundedCornerShape(16.dp)

/** Known before a sign of it is read, and the same whatever becomes of it: nothing in the chat moves. Never most of the screen, so that a finger finds the chat beside it. */
@Composable
fun roomOf(kind: DrawnKind): Dp {
    val most = LocalWindowInfo.current.containerDpSize.height * .6f
    return head + minOf(most - head, when (kind) { DrawnKind.PAGE -> 390.dp; DrawnKind.DRAWING -> 300.dp; DrawnKind.DIAGRAM -> 240.dp }).coerceAtLeast(120.dp)
}

/** The frame: whose it is, what can be done with it, and the space under that. `from` is Score's; the title is the page's own and may say anything, so it stands below and quiet. */
@Composable
fun DrawnFrame(from: String, title: String, modifier: Modifier, buttons: @Composable RowScope.() -> Unit = { }, body: @Composable () -> Unit) =
    Column(modifier.fillMaxWidth().clip(DrawnShape).background(colors.card).border(1.dp, colors.line, DrawnShape)) {
        Row(Modifier.fillMaxWidth().height(head).padding(start = 16.dp, end = 6.dp), Arrangement.spacedBy(2.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(from, Modifier.semantics { heading() }, style = Type.strong, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(title, color = colors.muted, style = Type.under, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            buttons()
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.line))
        Box(Modifier.fillMaxWidth().weight(1f).clipToBounds(), Alignment.Center) { body() }
    }

/** `name`: for whoever hears it without seeing what it belongs to. */
@Composable
fun Small(words: String, name: String, onClick: () -> Unit) = Box(
    Modifier.clip(RoundedCornerShape(18.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 36.dp).padding(horizontal = 12.dp).semantics { contentDescription = name },
    Alignment.Center,
) { Text(words, color = colors.soft, style = Type.muted.copy(fontWeight = FontWeight.SemiBold), maxLines = 1) }

/** A page, a drawing or a diagram in the chat, drawn at once in a space that keeps its size. `isReady`: false while its reply is written. */
@Composable
fun DrawnCard(drawn: Drawn, isReady: Boolean, message: Message, world: ChatWorld, modifier: Modifier = Modifier.height(roomOf(drawn.kind))) {
    var showsCode by rememberSaveable { mutableStateOf(false) }
    val drawings = world.presses.drawings
    val id = remember { Any() }
    val face = if (isReady && !showsCode) faceOf(id, drawn, drawings) else null
    val isCode = showsCode || face is Face.Fails
    val from = fromOf(drawn.kind, message, world)
    DrawnFrame(from, titleOf(drawn), modifier, {
        if (isReady) {
            // What has a mistake has no way back.
            if (isCode && (face as? Face.Fails)?.isForGood != true) Small("Drawing", "Draw ${drawn.title}") { if (showsCode) showsCode = false else drawings.again(id) }
            else if (!isCode) Small("Code", "Code of ${drawn.title}") { showsCode = true }
            Small("Open", "Open ${drawn.title}") { world.nav.open(drawn, from) }
        }
    }) {
        when {
            !isReady -> Still("Drawing when the reply is done")
            face == null -> DrawnCode(drawn, null)
            else -> Painted(id, face, drawn, false, drawings)
        }
    }
}

/** Who made it, by what Score knows. */
internal fun fromOf(kind: DrawnKind, message: Message, world: ChatWorld) =
    world.inside.agents[message.agentId]?.name?.let { lineOf(it, 60) }?.ifEmpty { null }?.let { "${kind.title} by $it" } ?: "From a reply"

/** Its own; "" when it has none. The line keeps its place then. */
private fun titleOf(drawn: Drawn) = if (drawn.title == drawn.kind.title) "" else drawn.title

/** The same, filling the screen. Two fingers make it larger. */
@Composable
fun DrawnPage(drawn: Drawn, from: String, presses: ChatPresses, onClose: () -> Unit) = Column(
    // A press here isn't one on what lies under it.
    Modifier.fillMaxSize().background(colors.ground).pointerInput(Unit) { detectTapGestures { } }.semantics { paneTitle = from },
) {
    PageBar(from, onClose, under = titleOf(drawn), isTight = true)
    val id = remember { Any() }
    val face = faceOf(id, drawn, presses.drawings)
    Box(Modifier.weight(1f).fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)).clipToBounds(), Alignment.Center) {
        Painted(id, face, drawn, true, presses.drawings)
    }
}

@Composable
private fun faceOf(id: Any, drawn: Drawn, drawings: Drawings): Face {
    val inks = inks()
    DisposableEffect(id, drawn, inks.ground) {
        drawings.enter(id, drawn, inks)
        onDispose { drawings.leave(id) }
    }
    return drawings.face(id)
}

@Composable
private fun inks(): Inks {
    fun hex(colour: Color) = "#%06x".format(colour.toArgb() and 0xFFFFFF)
    return colors.run { Inks(ground.luminance() < .5f, hex(card)) }
}

@Composable
private fun Painted(id: Any, face: Face, drawn: Drawn, isOpen: Boolean, drawings: Drawings) {
    when (face) {
        is Face.Fails -> DrawnCode(drawn, face.sentence)
        is Face.Draws -> key(face.n) { AndroidView({ DrawnView(it, id, face, isOpen, drawings) }, Modifier.fillMaxSize(), onRelease = DrawnView::end) }
        Face.Waits -> Unit
    }
    if (face == Face.Waits || (face is Face.Draws && !face.isThere)) Still("Drawing…")
}

@Composable
private fun Still(words: String) = Box(Modifier.fillMaxSize().background(colors.card).padding(16.dp), Alignment.Center) { Text(words, color = colors.muted, style = Type.muted, textAlign = TextAlign.Center) }

/** In the same space: it scrolls inside, and the sentence says why it stands here. */
@Composable
private fun DrawnCode(drawn: Drawn, why: String?) {
    val code = remember(drawn) { shownCode(drawn) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (why != null) Quiet(why, Modifier.padding(start = 16.dp, top = 12.dp, end = 16.dp))
        SelectionContainer {
            Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp)) { Text(code.text, style = Type.under.copy(fontFamily = FontFamily.Monospace), softWrap = false) }
        }
        if (code.isCut) Quiet("This goes on. Open Score to read the rest.", Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp))
    }
}
