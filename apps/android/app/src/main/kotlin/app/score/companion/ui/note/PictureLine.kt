package app.score.companion.ui.note

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.note.PICTURE
import app.score.companion.model.Notes
import app.score.companion.model.OpenNote
import app.score.companion.model.Shot
import app.score.companion.model.WrittenNote
import app.score.companion.ui.Button
import app.score.companion.ui.Chip
import app.score.companion.ui.Quiet
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Type
import app.score.companion.ui.Unspoken
import app.score.companion.ui.colors

/** A line with a picture. A press chooses it, and then it can be taken out. */
@Composable
internal fun PictureLine(one: WrittenNote, note: OpenNote, id: Long, notes: Notes) = Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
    val isChosen = note.chosen == id && one.canWrite
    for (picture in note.picturesOf(id)) {
        val shot = notes.pictures.shot(one.draft, picture)
        LaunchedEffect(picture, shot == null) { if (shot == null) notes.pictures.load(one.draft, picture) }
        val shape = RoundedCornerShape(14.dp)
        val says = lineOf(picture.alt.substringBefore('|'), 200).ifEmpty { "Picture" }
        Box(
            Modifier.fillMaxWidth().clip(shape).background(colors.raised).border(if (isChosen) 3.dp else 1.dp, if (isChosen) colors.violet else colors.line, shape)
                .clickable(role = Role.Button) { if (shot is Shot.Not) notes.pictures.load(one.draft, picture, isAgain = true) else if (one.canWrite) note.chosen = if (isChosen) null else id }
                .semantics { contentDescription = if (shot is Shot.There) says else "$says, ${wordsOf(shot)}"; selected = isChosen },
            Alignment.Center,
        ) {
            if (shot is Shot.There) Image(shot.picture.asImageBitmap(), null, Modifier.fillMaxWidth().aspectRatio(shot.picture.run { width.toFloat() / height }.coerceAtLeast(.2f)), contentScale = ContentScale.Fit)
            else Column(Unspoken.heightIn(min = 160.dp).padding(16.dp), Arrangement.spacedBy(8.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                SignIcon(Sign.PHOTO, null, 24.dp, colors.muted)
                Text(wordsOf(shot), color = colors.muted, style = Type.muted, textAlign = TextAlign.Center)
            }
            if (picture.file != null && picture.file?.upload == null) Box(Modifier.align(Alignment.BottomStart).padding(10.dp)) { Chip("Not in Score yet") }
        }
    }
    val words = lineOf(note.textOf(id).replace(PICTURE, ' '), 2_000)
    if (words.isNotEmpty()) Text(words, color = colors.soft, style = Type.note)
    if (isChosen && words.isNotEmpty()) Quiet("Words beside a picture are changed on the web.")
    if (isChosen) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        Button("Keep it", { note.chosen = null }, Modifier.weight(1f))
        Button("Remove", { note.removePicture(id) }, Modifier.weight(1f), ink = colors.bad)
    }
}

private fun wordsOf(shot: Shot?) = if (shot is Shot.Not) "${shot.sentence} Press to try again." else "Loading…"
