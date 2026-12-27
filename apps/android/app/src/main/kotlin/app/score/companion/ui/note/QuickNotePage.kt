package app.score.companion.ui.note

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Written
import app.score.companion.core.api.lineOf
import app.score.companion.model.INBOX
import app.score.companion.model.Inside
import app.score.companion.ui.Button
import app.score.companion.ui.Choice
import app.score.companion.ui.Choices
import app.score.companion.ui.Nav
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignButton
import app.score.companion.ui.Type
import app.score.companion.ui.bar
import app.score.companion.ui.colors

/** Beside the Inbox so many folders stand on the page itself. */
private const val FOLDERS = 4

/** Kept on the phone from the first letter; Score gets it with Save. */
@Composable
fun QuickNotePage(inside: Inside, presses: Presses, nav: Nav) {
    val notes = presses.notes
    val one = notes.saving.quick
    val note = one?.page
    Row(Modifier.bar(hasBack = true), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        SignButton(Sign.CLOSE, "Close", nav::back)
        Text("Quick note", Modifier.weight(1f).semantics { heading() }, style = Type.agent)
        val shape = RoundedCornerShape(24.dp)
        Box(
            Modifier.clip(shape).background(colors.violetGround).border(1.dp, colors.violet, shape).clickable(role = Role.Button) { if (one != null && notes.save(one)) nav.back() }.heightIn(min = 48.dp).padding(horizontal = 18.dp),
            Alignment.Center,
        ) { Text("Save", color = colors.violetInk, style = Type.writer) }
    }
    if (one == null || note == null) return
    Written(one, note, presses, nav, bar = false, top = {
        Column(Modifier.fillMaxWidth()) {
            if (inside.cantReadNotes) Quiet("This phone can’t store what you write now. Save it before you leave the app.", Modifier.padding(bottom = 8.dp))
            val now = one.draft.folder
            val some = (listOf(INBOX) + notes.folders.filter { '/' !in it && !it.equals(INBOX, true) }.take(FOLDERS)).let { if (it.any { f -> f.equals(now, true) }) it else it + now }
            Choices {
                for (folder in some) Choice(if (folder.isEmpty()) "Top folder" else lineOf(folder, 60), folder.equals(now, true), { notes.folder(one, if (folder == INBOX) notes.folders.find { it.equals(INBOX, true) } ?: INBOX else folder) })
                if (notes.folders.size > some.size) Choice("Other…", false, { nav.over(SheetKind.NOTE_MOVE) })
            }
            Spacer(Modifier.height(8.dp))
            Title(one, note, notes, "Title")
        }
    })
}
