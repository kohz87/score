package app.score.companion.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.net.Place
import app.score.companion.model.Connection
import app.score.companion.model.FileAt
import app.score.companion.model.Shot
import app.score.companion.model.isText

fun sizeOf(bytes: Long): String = when {
    bytes < 1_000 -> "$bytes bytes"
    bytes < 1_000_000 -> "${bytes / 1_000} KB"
    else -> "${bytes / 1_000_000}.${bytes % 1_000_000 / 100_000} MB"
}

/** Beside each other, as in the mock-up; one alone takes the whole width. At home they come by themselves, away by a press: that costs data. */
@Composable
fun Pictures(files: List<FileAt>, isAlone: Boolean, world: ChatWorld) {
    val isHome = (world.inside.connection as? Connection.Here)?.place == Place.HOME
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (file in files) {
            val shot = world.presses.shot(file)
            Held(file, world.presses)
            if (isHome && shot == null) LaunchedEffect(file) { world.presses.load(file) }
            val name = lineOf(file.name, 80)
            Box(
                Modifier.weight(1f).aspectRatio(1.4f).clip(RoundedCornerShape(12.dp)).background(colors.raised)
                    .clickable(role = Role.Button) {
                        if (shot is Shot.There) world.nav.over(SheetKind.PICTURE, "${file.messageId}\n${file.n}") else world.presses.load(file)
                    }
                    .semantics { contentDescription = if (shot is Shot.There) "Picture $name. Open it" else "Load the picture $name" },
                Alignment.Center,
            ) {
                if (shot is Shot.There) Image(shot.picture.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                else Column(Unspoken.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    SignIcon(Sign.PHOTO, null, 24.dp, colors.muted)
                    Text(
                        when (shot) { Shot.Coming -> "Loading…"; is Shot.Not -> shot.sentence; else -> name },
                        color = colors.muted, style = Type.under, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        if (files.size == 1 && !isAlone) Box(Modifier.weight(1f))
    }
}

/** As long as it stands here, it is not dropped from memory. */
@Composable
internal fun Held(file: FileAt, presses: ChatPresses) = DisposableEffect(file) {
    presses.hold(file)
    onDispose { presses.release(file) }
}

@Composable
fun FileRow(file: FileAt, size: Long?, world: ChatWorld) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.card).border(1.dp, colors.line, RoundedCornerShape(16.dp)).padding(end = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    val open = when {
        isText(file.name) -> SheetKind.PAPER
        isPicture(file.name) -> SheetKind.PICTURE
        else -> null
    }
    // What this app can't show is saved, and the phone opens it with what it has.
    Row(
        Modifier.weight(1f).then(if (open == null) Modifier else Modifier.clickable(onClickLabel = "Open", role = Role.Button) { world.nav.over(open, "${file.messageId}\n${file.n}") })
            .heightIn(min = 56.dp).padding(start = 14.dp, top = 4.dp, bottom = 4.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        SignIcon(Sign.FILE, null)
        TwoLines(lineOf(file.name), size?.let(::sizeOf), oneLine = true)
    }
    SignButton(Sign.SAVE, "Save ${lineOf(file.name, 80)}", { world.presses.save(file) })
}

private fun isPicture(name: String) = name.substringAfterLast('.', "").lowercase() in setOf("png", "jpg", "jpeg", "webp", "gif")

/** A text or a page of HTML as it was written: only read here, and never run. */
@Composable
fun PaperView(file: FileAt, presses: ChatPresses, onClose: () -> Unit) = Column(
    Modifier.fillMaxSize().background(colors.ground).pointerInput(Unit) { detectTapGestures { } }.semantics { paneTitle = lineOf(file.name) },
) {
    PageBar(lineOf(file.name), onClose, Sign.CLOSE) { SignButton(Sign.SAVE, "Save this file", { presses.save(file) }) }
    val paper = presses.paper(file)
    LaunchedEffect(file) { presses.read(file) }
    val lines = paper?.lines
    if (lines == null) return@Column Column(Modifier.padding(horizontal = 16.dp)) { Empty(paper?.trouble ?: "Reading it from Score…") }
    SelectionContainer {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 40.dp)) {
            items(lines) { Text(it, style = Type.under.copy(fontFamily = FontFamily.Monospace)) }
            if (paper.isCut) item("cut") { Quiet("This goes on. Save the file to read the rest.", Modifier.padding(top = 12.dp)) }
        }
    }
}

/** One picture, alone and as large as it goes. */
@Composable
fun PictureView(file: FileAt, presses: ChatPresses, onClose: () -> Unit) = Column(
    Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.safeDrawing),
) {
    Row(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        SignButton(Sign.CLOSE, "Close", onClose, ink = Color.White)
        Text(lineOf(file.name), Modifier.weight(1f), color = Color.White, style = Type.strong, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (!file.isNamed) SignButton(Sign.SAVE, "Save this picture", { presses.save(file) }, ink = Color.White)
    }
    var scale by remember { mutableFloatStateOf(1f) }
    var moved by remember { mutableStateOf(Offset.Zero) }
    val fingers = rememberTransformableState { _, zoom, pan, _ ->
        scale = (scale * zoom).coerceIn(1f, 6f)
        moved = if (scale == 1f) Offset.Zero else moved + pan * scale
    }
    val shot = presses.shot(file)
    Held(file, presses)
    Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().transformable(fingers), Alignment.Center) {
        LaunchedEffect(file, shot == null) { if (shot == null) presses.load(file) }
        when (shot) {
            is Shot.There -> Image(
                shot.picture.asImageBitmap(), "The picture ${lineOf(file.name, 80)}",
                Modifier.fillMaxSize().graphicsLayer { scaleX = scale; scaleY = scale; translationX = moved.x; translationY = moved.y },
            )
            is Shot.Not -> MiddleText(shot.sentence, color = Color.White)
            else -> MiddleText("Loading…", color = Color.White)
        }
    }
}
