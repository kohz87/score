package app.score.companion.ui.note

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.NoteVersions
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.nameOf
import app.score.companion.core.note.PICTURE
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.ui.Button
import app.score.companion.ui.ButtonLook
import app.score.companion.ui.Empty
import app.score.companion.ui.ListRow
import app.score.companion.ui.Nav
import app.score.companion.ui.PageBar
import app.score.companion.ui.Presses
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.TwoLines
import app.score.companion.ui.Type
import app.score.companion.ui.clock
import app.score.companion.ui.colors
import app.score.companion.ui.whenSaid
import java.time.LocalDateTime

/** How the note was before, and the way back to it. */
@Composable
fun VersionsPage(about: String, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) {
    val notes = presses.notes
    val page = Page(PageKind.VERSIONS, about)
    val one = notes.saving.find(about)
    val all = notes.versions?.takeIf { it.first == about }?.second
    val opened = notes.version?.let { (commit, text) -> all?.items?.find { it.commit == commit }?.let { it to text } }
    BackHandler(opened != null && nav.sheet == null) { notes.closeVersion() }
    if (opened != null) {
        val (item, text) = opened
        PageBar(dayAndTime(item, now), notes::closeVersion, under = lineOf(item.by, 80).ifEmpty { null })
        val lines = remember(text) { text.split('\n') }
        LazyColumn(Modifier.weightless().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)), contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 26.dp)) {
            if (one != null && one.canWrite && all?.items?.firstOrNull() !== item) item("back") {
                val isBusy = one.draft.id in notes.busy
                Button(if (isBusy) "One moment…" else "Make this the note again", { notes.restore(one, item.commit) { nav.back() } }, Modifier.fillMaxWidth().padding(bottom = 14.dp), ButtonLook.INK, isOn = !isBusy)
            }
            items(lines) { SelectionContainer { Text(it.replace("$PICTURE", "(picture)").ifEmpty { " " }, color = colors.soft, style = Type.note) } }
        }
        return
    }
    PageBar("Older versions", nav::back, under = lineOf(one?.title ?: nameOf(about), 120))
    PageList(notes.troubles[page], all?.items, inside, { notes.again(page) }, "There is no older version yet.") {
        val items = all?.items.orEmpty()
        itemsIndexed(items, { _, it -> it.commit }) { n, item ->
            NoteRow(dayAndTime(item, now), AnnotatedString(listOf(lineOf(item.by, 80), lineOf(item.words, 200)).filter(String::isNotEmpty).joinToString(": ")), if (n == 0) "Now" else null, n == items.lastIndex, Sign.CLOCK) { notes.look(page, item.commit) }
        }
    }
}

private fun Modifier.weightless() = fillMaxSize()
private fun dayAndTime(item: NoteVersions.Item, now: LocalDateTime) = whenSaid(item.made, now).let { day -> clock(item.made).let { if (day == it) "Today, $it" else "$day, $it" } }

@Composable
private fun PageList(trouble: String?, all: List<Any>?, inside: Inside, onAgain: () -> Unit, none: String, rows: LazyListScope.() -> Unit) = LazyColumn(
    Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)), contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 26.dp),
) {
    if (trouble != null) item("trouble") { Failed(trouble, onAgain) }
    else if (all == null) item("asking") { Empty(if (inside.connection is Connection.Here) "Asking Score…" else "Nothing was read yet.") }
    else if (all.isEmpty()) item("none") { Empty(none) }
    rows()
}

/** The way back for thirty days. */
@Composable
fun DeletedPage(inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) {
    val notes = presses.notes
    val page = Page(PageKind.DELETED)
    PageBar("Recently deleted", nav::back, under = "The last 30 days")
    PageList(notes.troubles[page], notes.deleted?.items, inside, { notes.again(page) }, "Nothing was deleted in the last 30 days.") {
        val items = notes.deleted?.items.orEmpty()
        itemsIndexed(items, { _, it -> "${it.commit} ${it.path}" }) { n, item ->
            ListRow(n == items.lastIndex) {
                SignIcon(Sign.FILE, null)
                TwoLines(lineOf(item.title, 200), "${folderWords(item.path)}, ${whenSaid(item.gone, now)}")
                Tag(if (item.commit in notes.busy) "One moment…" else "Bring back") { notes.bringBack(item.path, item.commit) }
            }
        }
    }
}
