package app.score.companion.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Message
import app.score.companion.core.net.Place
import app.score.companion.core.words.DrawnKind
import app.score.companion.core.words.Named
import app.score.companion.model.Connection
import app.score.companion.model.FileAt
import app.score.companion.model.Shot

private val KINDS = mapOf("picture" to null, "drawing" to DrawnKind.DRAWING, "page" to DrawnKind.PAGE)

/** What a reply names as a picture. Its space is that of what its name says; what it is shows when it has come. */
@Composable
fun NamedShown(named: Named, message: Message, world: ChatWorld) {
    if (named.kind !in KINDS || named.why != null) return Quiet(listOfNotNull(named.words.ifEmpty { "A picture" }, named.why?.let { "($it)" }).joinToString(" "))
    val kind = KINDS[named.kind]
    val presses = world.presses
    val file = FileAt(world.chatId, message.id, named.n, named.words.ifEmpty { kind?.title ?: "Picture" }, world.taskId, isNamed = true)
    val shot = presses.shot(file)
    Held(file, presses)
    val isHome = (world.inside.connection as? Connection.Here)?.place == Place.HOME
    if (isHome && shot == null) LaunchedEffect(file) { presses.load(file) }
    val room = if (kind != null) Modifier.height(roomOf(kind)) else Modifier.fillMaxWidth().aspectRatio(1.4f)
    when {
        shot is Shot.Page -> DrawnCard(shot.drawn, true, message, world, room)
        kind != null && shot !is Shot.There -> DrawnFrame(fromOf(kind, message, world), file.name, room) { NotYet(file, shot, Modifier.fillMaxSize(), presses) }
        shot is Shot.There -> Box(
            room.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.raised).clickable(role = Role.Button) { world.nav.over(SheetKind.PICTURE, "${file.messageId}\n${file.n}\nnamed") }
                .semantics { contentDescription = "Picture ${file.name}. Open it" },
            // The whole of it: a chart without its edge says something else.
        ) { Image(shot.picture.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit) }
        else -> NotYet(file, shot, room.clip(RoundedCornerShape(12.dp)).background(colors.raised), presses)
    }
}

/** At home it comes by itself, away by a press: that costs data. A press also asks again after a failure. */
@Composable
private fun NotYet(file: FileAt, shot: Shot?, modifier: Modifier, presses: ChatPresses) = Box(
    modifier.clickable(role = Role.Button) { presses.load(file) }.semantics { contentDescription = "Load ${file.name}${(shot as? Shot.Not)?.let { ". ${it.sentence}" }.orEmpty()}" }, Alignment.Center,
) {
    Column(Unspoken.padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        SignIcon(Sign.PHOTO, null, 24.dp, colors.muted)
        Text(
            when (shot) { Shot.Coming -> "Loading…"; is Shot.Not -> shot.sentence; else -> "Press to load" },
            color = colors.muted, style = Type.under, textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis,
        )
    }
}
