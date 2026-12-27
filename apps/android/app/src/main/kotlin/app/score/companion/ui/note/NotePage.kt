package app.score.companion.ui.note

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.nameOf
import app.score.companion.core.note.Kind
import app.score.companion.core.note.PICTURE
import app.score.companion.core.note.Piece
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.Notes
import app.score.companion.model.OpenNote
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stand
import app.score.companion.model.WrittenNote
import app.score.companion.model.target
import app.score.companion.ui.Button
import app.score.companion.ui.ButtonLook
import app.score.companion.ui.Card
import app.score.companion.ui.Chip
import app.score.companion.ui.Empty
import app.score.companion.ui.Nav
import app.score.companion.ui.PageBar
import app.score.companion.ui.Presses
import app.score.companion.ui.Quiet
import app.score.companion.ui.Section
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Sign
import app.score.companion.ui.SignButton
import app.score.companion.ui.Type
import app.score.companion.ui.Unspoken
import app.score.companion.ui.bar
import app.score.companion.ui.colors
import app.score.companion.ui.things
import app.score.companion.ui.typedIn
import app.score.companion.ui.whenSaid
import java.time.LocalDateTime
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first

/** A note, to read and to write in the same place: a press puts the caret there, the pen puts it at the end, the check takes it away. */
@Composable
fun NotePage(about: String, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) {
    val notes = presses.notes
    val one = notes.saving.find(about)
    val note = one?.page
    if (note == null) return Column(Modifier.fillMaxSize()) {
        PageBar(lineOf(nameOf(about), 80), nav::back)
        val trouble = notes.troubles[Page(PageKind.NOTE, about)]
        Column(Modifier.padding(horizontal = 16.dp)) {
            if (trouble != null) Failed(trouble) { notes.again(Page(PageKind.NOTE, about)) } else Empty(if (inside.connection is Connection.Here) "Asking Score…" else "This note isn’t on the phone. It opens when Score is reached.")
        }
    }
    LaunchedEffect(one.draft.path) { one.draft.path?.let { nav.renamed(about, it) } }
    val stand = one.stand
    // Once: whoever puts the sheet away goes on writing, and a line on the page leads back to it.
    LaunchedEffect(stand) { if (stand is Stand.Choose && !one.isAsked) { one.isAsked = true; nav.over(SheetKind.NOTE_CHOICE) } }
    val focus = LocalFocusManager.current
    Row(Modifier.bar(hasBack = true), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        SignButton(Sign.BACK, "Back", nav::back)
        val folder = one.draft.path?.let(::folderWords) ?: one.draft.folder
        Text(lineOf(folder.replace("/", " › "), 120), Modifier.weight(1f), color = colors.muted, style = Type.muted, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
        when {
            note.writing != null || one.isNaming -> SignButton(Sign.CHECK, "Done", { focus.clearFocus() })
            one.canWrite -> SignButton(Sign.PEN, "Write", note::toEnd)
            else -> Box(Modifier.size(48.dp))
        }
    }
    Written(one, note, presses, nav, bar = true, top = { Top(one, note, inside, notes, nav) }) {
        val from = one.note?.linkedFrom.orEmpty()
        if (from.isNotEmpty()) item("linked") { Section("Linked from", 26.dp) }
        itemsIndexed(from, { n, it -> "from $n ${it.path}" }) { n, it -> NoteRow(it.title, AnnotatedString(lineOf(it.line, 300)), whenSaid(it.at, now), n == from.lastIndex) { nav.page(Page(PageKind.NOTE, it.path)) } }
    }
}

/** What stands over the text: the title, the tags, and what the person has to know. */
@Composable
private fun Top(one: WrittenNote, note: OpenNote, inside: Inside, notes: Notes, nav: Nav) = Column(Modifier.fillMaxWidth()) {
    val said = one.note
    Title(one, note, notes, "Title")
    if (said?.tags.orEmpty().isNotEmpty()) FlowRow(Modifier.padding(bottom = 4.dp), Arrangement.spacedBy(8.dp)) {
        for (tag in said!!.tags) Tag("#${lineOf(tag, 60)}") { notes.words.clearText(); notes.tag = tag; nav.page(Page(PageKind.KNOWLEDGE)) }
    }
    if (said?.hidden == true) Row(Modifier.padding(bottom = 8.dp)) { Chip("Agents can’t read this") }
    when (said?.readOnly) {
        "long" -> Quiet("This note is too long for the phone. This is its beginning; all of it is on the web, and it is changed there.", Modifier.padding(bottom = 8.dp))
        "memory" -> Quiet("An agent remembers this. It is corrected under Memory.", Modifier.padding(bottom = 8.dp))
        "coding" -> Quiet("A coding program keeps this file. It is only read here.", Modifier.padding(bottom = 8.dp))
        null -> Unit
        else -> Quiet("This note is changed on the web only.", Modifier.padding(bottom = 8.dp))
    }
    if (said != null && said.properties > 0) Quiet("${things(said.properties, "more property", "more properties")}, on the web", Modifier.padding(bottom = 8.dp))
    if (inside.cantReadNotes && one.canWrite) Quiet("This phone can’t store what you write now. Keep the app open until it is saved.", Modifier.padding(bottom = 8.dp))
    StandLine(one, nav)
}

@Composable
internal fun StandLine(one: WrittenNote, nav: Nav) = Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
    when (val stand = one.stand) {
        Stand.Quiet -> Unit
        Stand.Waits -> Quiet("Kept on this phone. It is saved when Score answers.", Modifier.padding(bottom = 8.dp))
        is Stand.Choose -> Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Quiet("Changed elsewhere in the same place. Yours is kept on this phone.", Modifier.weight(1f))
            Button("Choose", { nav.over(SheetKind.NOTE_CHOICE) })
        }
        Stand.Gone -> Card(Modifier.padding(vertical = 8.dp), waits = !one.draft.isSaved) {
            Text(if (one.draft.isSaved) "This note was deleted or moved." else "This note was deleted or moved. What you wrote is kept on this phone.", style = Type.body)
            if (!one.draft.isSaved) Button("Choose", { nav.over(SheetKind.NOTE_CHOICE) }, Modifier.fillMaxWidth().padding(top = 12.dp), ButtonLook.YOU)
        }
        is Stand.Refused -> Card(Modifier.padding(vertical = 8.dp), waits = true) {
            Text(stand.message, color = colors.bad, style = Type.body)
            Quiet("What you wrote is kept on this phone.", Modifier.padding(top = 4.dp))
            if (!one.draft.isSaved) Button("Choose", { nav.over(SheetKind.NOTE_CHOICE) }, Modifier.fillMaxWidth().padding(top = 12.dp))
        }
    }
}

/** `.nt`. When the title is a line of the text or a property, it is changed there. */
@Composable
internal fun Title(one: WrittenNote, note: OpenNote, notes: Notes, hint: String) {
    val state = remember(one.draft.id) { TextFieldState(one.title) }
    val isOfName = one.canWrite && (one.draft.path == null || one.note?.titleFrom?.let { it == "name" } ?: true)
    val name by rememberUpdatedState(one.title)
    var isIn by remember { mutableStateOf(false) }
    LaunchedEffect(name, isIn) { if (!isIn && state.text.toString() != name) state.setTextAndPlaceCursorAtEnd(name) }
    LaunchedEffect(one.draft.id) { snapshotFlow { state.text.toString() }.drop(1).collect { if (isIn) notes.saving.name(one, it) } }
    BasicTextField(
        state,
        Modifier.fillMaxWidth().typedIn().onFocusChanged {
            if (it.isFocused) { isIn = isOfName; one.isNaming = isOfName } else if (isIn) { isIn = false; notes.saving.name(one, state.text.toString()); notes.saving.named(one) }
        }.padding(top = 4.dp, bottom = 8.dp).semantics { contentDescription = "Title"; heading() },
        readOnly = !isOfName,
        // Enter goes on to the text.
        inputTransformation = remember(note) { InputTransformation {
            val said = asCharSequence().toString()
            if ('\n' !in said) return@InputTransformation
            val isEnter = said.length == originalText.length + 1
            for (i in said.indices.reversed()) if (said[i] == '\n') replace(i, i + 1, if (isEnter) "" else " ")
            if (isEnter) note.toEnd()
        } },
        textStyle = Type.title.copy(color = colors.ink), cursorBrush = SolidColor(colors.violet), lineLimits = TextFieldLineLimits.MultiLine(1, 6),
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
        decorator = { field -> Box { if (state.text.isEmpty()) Text(hint, Unspoken, color = colors.muted, style = Type.title); field() } },
    )
}

/** The text with its bars. `bar`: with the ways to other notes under it. `end`: what stands below the text. */
@Composable
internal fun Written(one: WrittenNote, note: OpenNote, presses: Presses, nav: Nav, bar: Boolean, top: @Composable () -> Unit, end: LazyListScope.() -> Unit = { }) = key(note) {
    val notes = presses.notes
    val list = rememberSaveable(one.draft.id, saver = LazyListState.Saver) { LazyListState() }
    var isShown by remember { mutableStateOf(true) }
    val scrolls = remember { object : NestedScrollConnection {
        override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
            if (consumed.y < -6 || consumed.y > 6 || available.y > 6) isShown = consumed.y > 6 || available.y > 6
            return Offset.Zero
        }
    } }
    LaunchedEffect(note.go) {
        // What isn't on the screen has no field yet. The first line of the list is what stands over the text.
        val go = note.go?.takeIf { note.laid.indexOf(it.id) >= 0 } ?: return@LaunchedEffect
        val at = note.laid.itemOf(go)
        if (list.layoutInfo.visibleItemsInfo.none { it.index == at }) list.scrollToItem(at)
    }
    /** The page doesn't go to a field that gets the keyboard. */
    var isStill by remember { mutableStateOf(false) }
    val usual = LocalBringIntoViewSpec.current
    val follows = remember(usual) { object : BringIntoViewSpec {
        override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = if (isStill) 0f else usual.calculateScrollDistance(offset, size, containerSize)
    } }
    // From before the list is measured with what came in.
    val top = remember(note.stay) { Snapshot.withoutReadObservation { list.layoutInfo.visibleItemsInfo.find { it.index == list.firstVisibleItemIndex }?.key } }
    LaunchedEffect(note.stay) {
        // The list finds a field that is written in by its place, and only near what is seen. Farther away it is gone now: it is fetched back, and the page stays where one reads.
        val stay = note.stay ?: return@LaunchedEffect
        withFrameNanos { }
        if (note.writing == null && note.go == null) {
            val (first, above) = (note.itemWith(top) ?: list.firstVisibleItemIndex) to list.firstVisibleItemScrollOffset
            isStill = true
            try {
                note.go = stay
                if (snapshotFlow { note.go }.first { it !== stay } == null) { withFrameNanos { }; list.scrollToItem(first, above); repeat(5) { withFrameNanos { } } }
            } finally { isStill = false }
        }
        note.stay = null
    }
    LaunchedEffect(note.isLeft, note.isPressed) { if (note.isLeft && !note.isPressed) { withFrameNanos { }; while (!note.cut()) delay(300) } }
    /** How far each table is moved sideways. */
    val slides = remember { HashMap<Long, ScrollState>() }
    fun link(isTyped: Boolean) { if (note.beginLink(isTyped)) nav.over(SheetKind.NOTE_LINK) }
    Writable(note, one.canWrite, { uri, held -> presses.notePicture(one, uri, held) }) {
        BoxWithConstraints(Modifier.weight(1f)) {
            val wide = maxWidth - 32.dp
            CompositionLocalProvider(LocalBringIntoViewSpec provides follows) { LazyColumn(Modifier.fillMaxSize().nestedScroll(scrolls).pressedOn(note), list, PaddingValues(start = 16.dp, end = 16.dp, bottom = if (bar) 100.dp else 24.dp)) {
                item("top") { top() }
                val laid = note.laid
                laid.ids.forEachIndexed { n, id ->
                    val table = laid.grid(id)
                    if (table != null) tableGrid(note, id, table, one.canWrite, wide, slides.getOrPut(id) { ScrollState(0) })
                    else item(id) { PieceShown(one, note, id, laid.pieces[n], notes, { opens(it, one, presses, nav) }) { link(true) } }
                }
                end()
                // A short note is easily missed by a finger; TalkBack has the pen.
                if (one.canWrite) item("below") { Box(Modifier.fillMaxWidth().height(140.dp).pointerInput(note) { detectTapGestures { note.toEnd() } }) }
            } }
            // On a low page the words under the signs would leave no line of the text.
            if (bar) NoteBar(LocalDensity.current.fontScale < 1.3f || this.maxHeight > 420.dp, isShown && note.writing == null && !one.isNaming, Modifier.align(Alignment.BottomCenter).padding(start = 16.dp, end = 16.dp, bottom = 18.dp), nav::over) { nav.page(Page(PageKind.QUICK_NOTE)) }
        }
        if (one.draft.id in notes.adding) Quiet("Adding the picture…", Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite })
        if (note.writing != null || !bar) WriteBar(note, { link(false) }) { nav.over(SheetKind.NOTE_PHOTO) }
    }
}

/** Which one of the list has this key now. */
private fun OpenNote.itemWith(key: Any?): Int? {
    var at = 1
    for (id in laid.ids) {
        val rows = laid.grid(id)?.height
        val row = if (rows == null) 0.takeIf { key == id } else (0..<rows).find { rowKey(id, it) == key }
        if (row != null) return at + row
        at += rows ?: 1
    }
    return null
}

/** Before anything on the page gets the press. */
private fun Modifier.pressedOn(note: OpenNote) = pointerInput(note) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        note.isPressed = true
        try { do { val now = awaitPointerEvent(PointerEventPass.Initial) } while (now.changes.any { it.pressed }) } finally { note.isPressed = false }
    }
}

private fun opens(target: String, one: WrittenNote, presses: Presses, nav: Nav) {
    if (Regex("[a-zA-Z][a-zA-Z0-9+.-]*:.*").matches(target)) return nav.over(SheetKind.LINK, target)
    val path = presses.notes.target(one, target)
    if (path != null) nav.page(Page(PageKind.NOTE, path)) else presses.say("There is no note “${lineOf(target, 60)}” yet.")
}

@Composable
private fun PieceShown(one: WrittenNote, note: OpenNote, id: Long, piece: Piece, notes: Notes, onLink: (String) -> Unit, onNewLink: () -> Unit) =
    if (piece.kind == Kind.PICTURE) PictureLine(one, note, id, notes)
    // A picture inside a table or HTML has a place there that only the web can show.
    else StretchField(note, id, if (piece.kind == Kind.STRETCH) null else note.laid.partsOf(id).let { Plain(note.laid.indexOf(id) - it.first + 1, it.last - it.first + 1) }, one.canWrite && (piece.kind == Kind.STRETCH || note.picturesOf(id).isEmpty()), onLink, onNewLink)
