package app.score.companion.ui.note

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.folderOf
import app.score.companion.core.api.lineOf
import app.score.companion.core.note.nameFor
import app.score.companion.model.Inside
import app.score.companion.model.Notes
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stand
import app.score.companion.model.WrittenNote
import app.score.companion.model.askAbout
import app.score.companion.model.linkTo
import app.score.companion.model.named
import app.score.companion.ui.Button
import app.score.companion.ui.ButtonLook
import app.score.companion.ui.Card
import app.score.companion.ui.Empty
import app.score.companion.ui.Field
import app.score.companion.ui.ListRow
import app.score.companion.ui.LongSheet
import app.score.companion.ui.Nav
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.RowsPadding
import app.score.companion.ui.Section
import app.score.companion.ui.Sheet
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Tab
import app.score.companion.ui.TakePicture
import app.score.companion.ui.TwoLines
import app.score.companion.ui.Type
import app.score.companion.ui.colors

/** The note that a sheet is about. */
internal fun noteOf(presses: Presses, nav: Nav): WrittenNote? = nav.page?.let { if (it.kind == PageKind.QUICK_NOTE) presses.notes.saving.quick else presses.notes.saving.find(it.about) }

@Composable
fun NoteSheets(kind: SheetKind, inside: Inside, presses: Presses, nav: Nav) {
    if (kind == SheetKind.NOTE_FILES) return FilesDrawer(inside, presses, nav)
    val one = noteOf(presses, nav) ?: return LaunchedEffect(Unit) { nav.close() }
    val notes = presses.notes
    when (kind) {
        SheetKind.NOTE_LINK -> ChooseNote("Link a note", "Name of the note", true, one, notes, nav) { path, title ->
            one.page?.link(if (path != null) notes.linkTo(path) else nameFor(title).also { notes.make(it) })
            nav.close()
        }
        SheetKind.NOTE_FIND -> ChooseNote("Find a note", "Find or create a note", false, one, notes, nav) { path, title -> nav.page(Page(PageKind.NOTE, path ?: notes.create(title))) }
        SheetKind.NOTE_MORE -> MoreSheet(one, inside, presses, nav)
        SheetKind.NOTE_MOVE -> FolderSheet(one, notes, nav)
        SheetKind.NOTE_TAG -> TagSheet(one, notes, nav)
        SheetKind.NOTE_PHOTO -> Sheet("Add a picture", nav::close) {
            Card(padding = RowsPadding) {
                Way(Sign.PHOTO, "Photos", "The place where they were taken is removed") { nav.close(); presses.notePhotos(one) }
                Way(Sign.CAMERA, "Take a picture", "Only this note gets it", isLast = true) { nav.over(SheetKind.NOTE_CAMERA) }
            }
        }
        SheetKind.NOTE_CAMERA -> TakePicture({ presses.noteTook(one, it); nav.close() }, nav::close)
        SheetKind.NOTE_CHOICE -> ChoiceSheet(one, notes, nav)
        else -> Unit
    }
}

@Composable
private fun Way(sign: Sign, title: String, under: String?, isLast: Boolean = false, ink: Color = colors.ink, onClick: (() -> Unit)?) =
    ListRow(isLast, if (onClick == null) Modifier.alpha(.6f) else Modifier.clickable(role = Role.Button, onClick = onClick)) {
        SignIcon(sign, null, tint = ink)
        TwoLines(title, under, ink)
    }

/** The five nearest names, and below them a new note with the words themselves. */
@Composable
private fun ChooseNote(title: String, hint: String, saysTitle: Boolean, one: WrittenNote, notes: Notes, nav: Nav, onChosen: (String?, String) -> Unit) = Sheet(title, nav::close, saysTitle = saysTitle) {
    val words = rememberTextFieldState()
    SearchBox(words, hint, Modifier.padding(bottom = 6.dp), isFirst = true)
    val asked = words.text.trim().toString()
    val some = notes.named(asked, but = one.draft.path.takeIf { saysTitle })
    some.forEachIndexed { n, it -> NoteRow(it.title, AnnotatedString(folderWords(it.path)), null, asked.isEmpty() && n == some.lastIndex) { onChosen(it.path, it.title) } }
    if (asked.isNotEmpty() && some.none { it.title.equals(asked, ignoreCase = true) }) NoteRow("Create “${lineOf(asked, 60)}”", AnnotatedString("In Inbox"), null, true, Sign.PLUS) { onChosen(null, asked.take(120)) }
    else if (some.isEmpty()) Empty(notes.trouble ?: if (notes.all == null) "Asking Score…" else "No notes yet.")
    Spacer(Modifier.imePadding())
}

@Composable
private fun MoreSheet(one: WrittenNote, inside: Inside, presses: Presses, nav: Nav) = Sheet(lineOf(one.title.ifBlank { "Untitled" }, 120), nav::close) {
    val notes = presses.notes
    val name = lineOf(inside.agents[inside.home?.main?.agentId]?.name ?: "your main agent", 40)
    val key = inside.mainChat
    val link = notes.askAbout(one)
    val isThere = one.draft.path != null
    val isBusy = one.draft.id in notes.busy
    Way(Sign.CHAT, "Ask $name about it", if (!isThere) "When the note is in Score" else if (link == null) "$name can’t read this note" else null, onClick = if (link == null || key == null) null else { {
        presses.draft(key).text.edit { append(if (length == 0 || charAt(length - 1).isWhitespace()) "$link " else " $link ") }
        nav.go(Tab.HOME)
    } })
    val canChange = isThere && one.canWrite && !isBusy
    Way(Sign.FOLDER, "Move to another folder", null, onClick = if (canChange) { { nav.over(SheetKind.NOTE_MOVE) } } else null)
    Way(Sign.PEN, "Add a tag", null, onClick = if (canChange) { { nav.over(SheetKind.NOTE_TAG) } } else null)
    Way(Sign.CLOCK, "Older versions", null, onClick = if (isThere) { { nav.page(Page(PageKind.VERSIONS, one.draft.path!!)) } } else null)
    Way(Sign.BIN, if (isBusy) "One moment…" else "Delete", null, true, colors.bad, if (canChange) { { notes.delete(one) { nav.page(Page(PageKind.KNOWLEDGE)) } } } else null)
}

@Composable
private fun FolderSheet(one: WrittenNote, notes: Notes, nav: Nav) = LongSheet(if (one.draft.isOpen) "Which folder?" else "Move to another folder", nav::close) {
    val now = one.draft.path?.let(::folderOf) ?: one.draft.folder
    val all = (listOf("") + notes.folders.sortedBy(String::lowercase)).distinct()
    if (notes.all == null) item { Empty(notes.trouble ?: "Asking Score…") }
    itemsIndexed(all) { n, folder ->
        ListRow(n == all.lastIndex, Modifier.selectable(folder == now, role = Role.RadioButton) {
            nav.close()
            if (one.draft.isOpen) notes.folder(one, folder) else if (folder != now) notes.move(one, folder)
        }) {
            SignIcon(Sign.FOLDER, null)
            TwoLines(if (folder.isEmpty()) "Top folder" else lineOf(folder.replace("/", " › "), 200), null)
            if (folder == now) SignIcon(Sign.CHECK, null)
        }
    }
}

@Composable
private fun TagSheet(one: WrittenNote, notes: Notes, nav: Nav) = Sheet("Add a tag", nav::close) {
    val words = rememberTextFieldState()
    val has = one.note?.tags.orEmpty()
    Field(words, "Name of the tag", Modifier.fillMaxWidth(), most = 1)
    val asked = words.text.toString().trim().removePrefix("#").replace(Regex("\\s+"), "-")
    fun add(tag: String) { nav.close(); notes.tag(one, add = listOf(tag)) }
    FlowRow(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp)) {
        for (it in notes.all?.tags.orEmpty().filter { it.tag !in has && it.tag.contains(asked, true) }.sortedByDescending { it.count }.take(12)) Tag("#${lineOf(it.tag, 60)}") { add(it.tag) }
    }
    if (has.isNotEmpty()) {
        Section("Press one to take it away")
        FlowRow(Modifier, Arrangement.spacedBy(8.dp)) { for (tag in has) Tag("#${lineOf(tag, 60)}", true) { nav.close(); notes.tag(one, remove = listOf(tag)) } }
        Quiet("A tag that is written in the text is taken away there.", Modifier.padding(start = 4.dp, top = 6.dp))
    }
    Button("Add", { add(asked) }, Modifier.fillMaxWidth().padding(top = 14.dp).imePadding(), ButtonLook.INK, isOn = asked.isNotEmpty() && asked !in has)
}

/** Nothing that was written goes without a press here. */
@Composable
private fun ChoiceSheet(one: WrittenNote, notes: Notes, nav: Nav) {
    var isSure by remember { mutableStateOf(false) }
    fun done(what: () -> Unit): () -> Unit = { nav.close(); what() }
    if (one.stand is Stand.Choose) Sheet("Both of you changed this", nav::close) {
        val name = lineOf(one.title.ifBlank { "Untitled" }, 80)
        Text("“$name” was changed elsewhere while you wrote, in the same place.", Modifier.padding(horizontal = 4.dp), color = colors.muted, style = Type.body)
        Button("Keep both", done { notes.saving.keepBoth(one) }, Modifier.fillMaxWidth().padding(top = 16.dp), ButtonLook.INK)
        Quiet("Yours becomes a note of its own: “$name, from this phone”.", Modifier.padding(start = 4.dp, top = 6.dp, bottom = 10.dp))
        Button("Use mine", done { notes.saving.useMine(one) }, Modifier.fillMaxWidth())
        Quiet("The other text goes to Older versions. You hear it if Score can’t keep it there.", Modifier.padding(start = 4.dp, top = 6.dp, bottom = 10.dp))
        if (!isSure) Button("Use theirs", { isSure = true }, Modifier.fillMaxWidth())
        else {
            Text("What you wrote on this phone since then goes for good.", Modifier.padding(start = 4.dp, bottom = 8.dp), color = colors.bad, style = Type.strong)
            Button("Yes, use theirs", done { notes.saving.useTheirs(one) }, Modifier.fillMaxWidth(), ink = colors.bad)
        }
    } else Sheet(if (one.stand is Stand.Gone) "This note isn’t there any more" else "Score didn’t take this", nav::close) {
        Text("What you wrote is still on this phone.", Modifier.padding(horizontal = 4.dp), color = colors.muted, style = Type.body)
        Button("Save as a new note", done { notes.saving.asNew(one) }, Modifier.fillMaxWidth().padding(top = 16.dp), ButtonLook.INK)
        Button("Throw away", done { notes.saving.drop(one); nav.page(Page(PageKind.KNOWLEDGE)) }, Modifier.fillMaxWidth().padding(top = 10.dp), ink = colors.bad)
    }
}
