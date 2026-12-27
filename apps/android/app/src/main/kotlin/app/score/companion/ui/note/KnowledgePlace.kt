package app.score.companion.ui.note

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.FoundNotes
import app.score.companion.core.api.folderOf
import app.score.companion.core.api.lineOf
import app.score.companion.core.words.rowsOf
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Notes
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stand
import app.score.companion.ui.Button
import app.score.companion.ui.Card
import app.score.companion.ui.ConnectionStrip
import app.score.companion.ui.Empty
import app.score.companion.ui.ListRow
import app.score.companion.ui.Nav
import app.score.companion.ui.PageBar
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.Section
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignIcon
import app.score.companion.ui.Small
import app.score.companion.ui.Type
import app.score.companion.ui.Unspoken
import app.score.companion.ui.colors
import app.score.companion.ui.things
import app.score.companion.ui.typedIn
import app.score.companion.ui.whenSaid
import java.time.LocalDateTime

/** `.sf` */
@Composable
fun SearchBox(words: TextFieldState, says: String, modifier: Modifier = Modifier, isFirst: Boolean = false) {
    val shape = RoundedCornerShape(26.dp)
    val requester = remember { FocusRequester() }
    if (isFirst) LaunchedEffect(Unit) { requester.requestFocus() }
    BasicTextField(
        words, modifier.fillMaxWidth().focusRequester(requester).typedIn().semantics { contentDescription = says }, textStyle = Type.input.copy(color = colors.ink), cursorBrush = SolidColor(colors.violet),
        lineLimits = TextFieldLineLimits.SingleLine, keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Search),
        decorator = { field ->
            Row(Modifier.background(colors.card, shape).border(1.dp, colors.line, shape).heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                SignIcon(Sign.SEARCH, null, tint = colors.muted)
                Box(Modifier.weight(1f), Alignment.CenterStart) {
                    if (words.text.isEmpty()) Text(says, Unspoken, color = colors.muted, style = Type.input, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    field()
                }
            }
        },
    )
}

/** `.tg` */
@Composable
fun Tag(words: String, isOn: Boolean = false, onClick: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    // As small as the mock-up has it, and 48 dp for the finger.
    Box(Modifier.clip(shape).clickable(role = Role.Button, onClick = onClick).semantics { selected = isOn }.heightIn(min = 48.dp), Alignment.Center) {
        Box(Modifier.background(if (isOn) colors.violetGround else Color.Transparent, shape).border(1.dp, if (isOn) colors.violet else colors.line, shape).heightIn(min = 36.dp).padding(horizontal = 13.dp, vertical = 7.dp), Alignment.Center) {
            Text(words, color = if (isOn) colors.violetInk else colors.soft, style = Type.writer.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Normal))
        }
    }
}

@Composable
fun NoteRow(title: String, under: AnnotatedString, time: String?, isLast: Boolean, sign: Sign = Sign.FILE, onClick: () -> Unit) = ListRow(isLast, Modifier.clickable(role = Role.Button, onClick = onClick)) {
    SignIcon(sign, null)
    Column(Modifier.weight(1f)) {
        Text(lineOf(title, 200), style = Type.strong, maxLines = if (LocalDensity.current.fontScale < 1.3f) 1 else 3, overflow = TextOverflow.Ellipsis)
        if (under.isNotEmpty()) Text(under, color = colors.muted, style = Type.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    if (time != null) Quiet(time)
}

internal fun folderWords(path: String) = folderOf(path).ifEmpty { "Top folder" }

/** What was looked for stands in the text's own colour. */
@Composable
private fun lineOfFound(item: FoundNotes.Item): AnnotatedString {
    val ink = colors.ink
    return buildAnnotatedString {
        for (bit in item.line) { val words = bit.text.replace(Regex("\\s+"), " "); if (bit.hit) withStyle(SpanStyle(ink, fontWeight = FontWeight.SemiBold)) { append(words) } else append(words) }
        if (item.line.isEmpty()) append(folderWords(item.path))
    }
}

@Composable
fun KnowledgePlace(inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) = Box(Modifier.fillMaxSize()) {
    val notes = presses.notes
    val all = notes.all
    val words = notes.words
    LaunchedEffect(words) { snapshotFlow { words.text.toString() }.collect { if (it.isNotBlank()) notes.tag = ""; notes.search(it) } }
    fun open(path: String) = nav.page(Page(PageKind.NOTE, path))
    val rows = rowsOf(notes, inside)
    Column(Modifier.fillMaxSize()) {
        PageBar("Knowledge", nav::back)
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)), notes.place, PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 100.dp),
        ) {
            item("search") { SearchBox(words, "Search notes and tags", Modifier.padding(bottom = 14.dp)) }
            item("strip") {
                Column {
                    if (inside.connection !is Connection.Here) ConnectionStrip(inside, presses) { nav.over(SheetKind.AGAIN) }
                    Unsaved(inside, notes) { nav.page(Page(PageKind.NOTE, it)) }
                    notes.gone?.let { gone ->
                        Card(Modifier.padding(bottom = 12.dp).semantics { liveRegion = LiveRegionMode.Polite }, padding = PaddingValues(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("“${lineOf(gone.title, 80)}” was deleted", Modifier.weight(1f), style = Type.body)
                                Tag("Undo") { notes.bringBack(gone.path, gone.commit) }
                            }
                        }
                    }
                }
            }
            when {
                all == null -> item("none") { notes.trouble?.let { Failed(it) { notes.list(true) } } ?: Empty(if (inside.connection is Connection.Here) "Asking Score…" else "Nothing was read yet.") }
                words.text.isNotBlank() -> found(notes, words.text.trim().toString(), now, ::open)
                notes.tag.isNotEmpty() -> {
                    item("tags") { Tags(notes) }
                    val some = all.notes.filter { notes.tag in it.tags }.sortedByDescending { it.at }
                    item("count") { Section(things(some.size, "note", "notes")) }
                    itemsIndexed(some, { _, it -> it.path }) { n, one -> NoteRow(one.title, AnnotatedString(folderWords(one.path)), whenSaid(one.at, now), n == some.lastIndex) { open(one.path) } }
                }
                else -> {
                    notes.trouble?.let { item("trouble") { Failed(it) { notes.list(true) } } }
                    tree(rows, inside, null, { notes.open[it.key] = !it.isOpen }, ::open) { nav.page(Page(PageKind.MEMORY, it)) }
                    if (all.notes.isEmpty() && all.folders.isEmpty()) item("empty") { Empty("No notes yet. Write a quick note, and it is here and on the web.") }
                    if (all.more) item("more") { Quiet("Score has more notes than the phone lists. Search finds all of them.", Modifier.padding(4.dp)) }
                    if (all.tags.isNotEmpty()) {
                        item("tags title") { Section("Tags") }
                        item("tags") { Tags(notes) }
                    }
                    item("deleted") { Small("Recently deleted", { nav.page(Page(PageKind.DELETED)) }, Modifier.padding(top = 10.dp)) }
                }
            }
        }
    }
    if (all != null && !WindowInsets.isImeVisible) QuickButton(Modifier.align(Alignment.BottomEnd)) { nav.page(Page(PageKind.QUICK_NOTE)) }
}

private fun LazyListScope.found(notes: Notes, words: String, now: LocalDateTime, onOpen: (String) -> Unit) {
    val (asked, found) = notes.found ?: return item("asking") { Quiet("Searching…", Modifier.padding(4.dp)) }
    item("count") { Section(if (asked == words || found.count > 0) things(found.count, "note", "notes") else "Searching…") }
    if (found.items.isEmpty() && asked == words) item("none") { Quiet("No note or tag has these words.", Modifier.padding(4.dp)) }
    itemsIndexed(found.items, { _, it -> it.path }) { n, one -> NoteRow(one.title, lineOfFound(one), whenSaid(one.at, now), n == found.items.lastIndex) { onOpen(one.path) } }
}

/** `.fab` */
@Composable
private fun QuickButton(modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    Row(
        modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)).padding(18.dp).shadow(8.dp, shape).clip(shape).background(colors.floating).clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 56.dp).padding(horizontal = 20.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        SignIcon(Sign.PEN, null, tint = Color.White)
        Text("Quick note", color = Color.White, style = Type.strong)
    }
}

/** At first the ones that are used most; a list of thousands would be nothing to choose from. */
private const val FIRST_TAGS = 24

@Composable
private fun Tags(notes: Notes) {
    var isWhole by rememberSaveable { mutableStateOf(false) }
    val all = notes.all?.tags.orEmpty().sortedByDescending { it.count }
    val shown = if (isWhole) all.take(500) else all.take(FIRST_TAGS).let { few -> if (notes.tag.isEmpty() || few.any { it.tag == notes.tag }) few else few + all.filter { it.tag == notes.tag } }
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        for (one in shown) Tag("#${lineOf(one.tag, 60)}", one.tag == notes.tag) { notes.tag = if (notes.tag == one.tag) "" else one.tag }
        if (!isWhole && all.size > FIRST_TAGS) Small("All ${all.size}", { isWhole = true })
    }
}

/** What Score doesn't have yet, wherever the person looks for it. A press opens the first of them. */
@Composable
fun Unsaved(inside: Inside, notes: Notes, onOpen: (String) -> Unit) {
    if (inside.cantReadNotes) Card(Modifier.padding(bottom = 12.dp), waits = true) {
        Text("This phone can’t read what you wrote on notes", style = Type.card)
        Quiet("What isn’t in Score yet can’t be read now. Nothing was deleted, and it tries again by itself.", Modifier.padding(top = 4.dp))
    }
    val waiting = notes.saving.waiting
    if (waiting.isEmpty()) return
    val first = waiting.find { it.stand is Stand.Choose || it.stand is Stand.Gone || it.stand is Stand.Refused } ?: waiting.first()
    Card(Modifier.padding(bottom = 12.dp), waits = true, onClick = { onOpen(first.draft.path ?: first.draft.id) }) {
        Text(if (waiting.size == 1) "1 note isn’t saved yet" else "${waiting.size} notes aren’t saved yet", style = Type.card)
        Quiet("“${lineOf(first.title.ifBlank { "Untitled" }, 80)}”${if (first.stand == Stand.Waits) " is kept on this phone, and saved when Score answers." else " needs you."}", Modifier.padding(top = 4.dp))
    }
}

@Composable
fun Failed(words: String, onAgain: () -> Unit) = Card(Modifier.padding(bottom = 12.dp)) {
    Text(words, style = Type.body)
    Button("Try again", onAgain, Modifier.padding(top = 14.dp).fillMaxWidth())
}
