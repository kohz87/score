package app.score.companion.model

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import app.score.companion.core.note.Change
import app.score.companion.core.note.Kind
import app.score.companion.core.note.Laid
import app.score.companion.core.note.NotePicture
import app.score.companion.core.note.NoteText
import app.score.companion.core.note.PICTURE
import app.score.companion.core.note.Placed
import app.score.companion.core.note.Press
import app.score.companion.core.note.Spot
import app.score.companion.core.note.Table
import app.score.companion.core.note.Undo
import app.score.companion.core.note.after
import app.score.companion.core.note.atInWords
import app.score.companion.core.note.changeBetween
import app.score.companion.core.note.endingAt
import app.score.companion.core.note.fieldEnd
import app.score.companion.core.note.lineAt
import app.score.companion.core.note.piecesOf
import app.score.companion.core.note.tick
import app.score.companion.core.note.withoutMark

/** Score takes no longer text. */
private const val LONGEST_NOTE = 256_000
/** Milliseconds without a letter. */
const val RESTS = 3_000L
/** Milliseconds that what came from elsewhere waits for such a pause. */
const val WAITS = 10_000L

/**
 * The note on the page. Its text is the only truth; a field is asked what it says, and that becomes the smallest change of the text.
 * `changed` hears of each change that was made here, in order. `hasProperties`: they stand before this text in Score.
 */
class OpenNote(start: NoteText, private val now: () -> Long, val hasProperties: Boolean = false, private val say: (String) -> Unit = { }, private val changed: (Change) -> Unit = { }) {
    private val undo = Undo()
    private val fields = HashMap<Long, TextFieldState>()
    private var isDirty = false
    /** Where the caret was last: there goes a picture that was picked meanwhile. */
    private var caret: Int? = null

    var laid by mutableStateOf(Laid.of(start))
        private set
    var canUndo by mutableStateOf(false)
        private set
    /** The piece that is written in, and in a table its cell. */
    var writing by mutableStateOf<Long?>(null)
    var cell by mutableStateOf<Pair<Int, Int>?>(null)
    /** The field of that cell. */
    var cellField: TextFieldState? = null
    /** Where the caret is to go; its field takes it from here when it is drawn. */
    var go by mutableStateOf<Spot?>(null)
    /** Rows and columns that came in before the cell which is written in: its field goes with it, and the keyboard hears of nothing. */
    private val shifts = HashMap<Long, Pair<Int, Int>>()
    fun shiftOf(id: Long): Pair<Int, Int> = shifts[id] ?: (0 to 0)
    /** Where the caret was before something else came in above it: a row that is far from what is seen loses its field by that. */
    var stay by mutableStateOf<Spot?>(null)
    /** A piece was left, and the note is to be read anew into pieces: not in the same moment, for the finger may be on its way to another one. */
    var isLeft by mutableStateOf(false)
        private set
    /** A finger is on the page. */
    var isPressed by mutableStateOf(false)
    /** The picture that was pressed, or that the caret came to. */
    var chosen by mutableStateOf<Long?>(null)

    private fun shown(n: Int) = laid.shown(n)
    fun textOf(id: Long): String = laid.indexOf(id).let { if (it < 0) "" else shown(it).text }
    fun kindOf(id: Long?): Kind? = laid.indexOf(id).let { if (it < 0) null else laid.pieces[it].kind }
    fun picturesOf(id: Long): List<NotePicture> = laid.indexOf(id).let { n -> if (n < 0) emptyList() else laid.note.pictures.filter { it.at in laid.pieces[n].from until laid.pieces[n].to }.map(Placed::picture) }
    /** Of a part of long code: all of that code. */
    fun wholeOf(id: Long): String? = laid.partsOf(id).takeIf { it.first < it.last }?.let { laid.text.substring(laid.pieces[it.first].from, laid.pieces.fieldEnd(laid.text, it.last)) }?.also { say("All of this code was copied, not only this part.") }
    fun field(id: Long): TextFieldState = fields.getOrPut(id) { TextFieldState(textOf(id), TextRange.Zero) }

    /** Takes over what a field says now. Called after each of its changes, and before anything else happens to the note. */
    fun hear(id: Long, isTyped: Boolean = true) {
        val n = laid.indexOf(id)
        if (n < 0 || laid.pieces[n].kind == Kind.PICTURE) return
        if (laid.grid(id) != null) return cell?.takeIf { writing == id }?.let { (row, column) -> cellField?.let { write(id, row, column, it.text.toString()) } } ?: Unit
        val change = shown(n).changeTo(field(id).text.toString()) ?: return
        if (!did(listOf(change), isTyped, n)) match(field(id), textOf(id))
    }

    private val writtenIn get() = writing?.let { if (cell == null) fields[it] else cellField }
    /**
     * The keyboard holds a word, and somebody is just writing it. A word that rests is let go: some keyboards hold the one at the caret for as long as they are there.
     * And so is one when something has waited long enough, or whoever writes without a pause would send nothing.
     */
    private val isComposing: Boolean get() = writtenIn?.composition != null && now() - heardAt < RESTS && refusedAt.let { it == null || now() - it < WAITS }
    private var heardAt = Long.MIN_VALUE / 2
    private var refusedAt: Long? = null
    /** Nothing may move now: under a finger, or under a word of the keyboard. */
    val isHeld: Boolean get() = isPressed || isComposing

    /** Everything that is written in now, before the page is left. */
    fun hearAll() { writing?.let { hear(it) } }

    /** False: the note can't have that, and nothing was changed. */
    private fun did(changes: List<Change>, isTyped: Boolean, within: Int? = null): Boolean {
        val new = changes.fold(laid.note, NoteText::on)
        if (new.text.length > LONGEST_NOTE && new.text.length > laid.text.length) return false.also { say("This note is as long as one may be on the phone. Write on in another one.") }
        // Score would take the first lines for the note's properties.
        if (!hasProperties && new.text.startsWith("---") && piecesOf(new)[0].kind == Kind.PROPERTIES && laid.pieces[0].kind != Kind.PROPERTIES)
            return false.also { say("Two lines of --- at the start would make properties of what is between them. Write something above them first.") }
        undo.did(laid.note, changes, now(), isTyped)
        heardAt = now()
        play(changes, within)
        return true
    }

    private fun play(changes: List<Change>, within: Int? = null) {
        for (change in changes) {
            laid = laid.on(change, within)
            follow(change)
            changed(change)
        }
        isDirty = true
        canUndo = undo.canUndo
    }

    private fun follow(change: Change) {
        caret = caret?.let { change.moved(it, laid.text) }
        linking = linking?.let { (from, to) -> change.moved(from, laid.text) to change.moved(to, laid.text) }
    }

    /** Reads the note anew into pieces. What is the same piece keeps its field. */
    private fun read() {
        isLeft = false
        if (!isDirty) return
        laid = laid.read()
        isDirty = false
        matchAll()
    }

    /**
     * After a piece was left: the note is read anew, and the piece that somebody writes in by now stays as it is until it is left, too.
     * False: not now, for something would move under a finger or a word.
     */
    fun cut(): Boolean {
        if (isHeld) return false
        val spot = spotNow() ?: return true.also { read() }
        val at = laid.itemOf(spot)
        laid = laid.read(spot)
        isLeft = false
        matchAll()
        if (laid.itemOf(spot) != at) stay = spot
        return true
    }
    /** Every field says what the note has. */
    private fun matchAll() {
        fields.keys.retainAll(laid.ids.toSet())
        for ((id, field) in fields) match(field, textOf(id))
        cell?.let { (row, column) -> writing?.let(laid::grid)?.takeIf { it.has(row, column) }?.let { table -> cellField?.let { match(it, inField(it.text.toString(), table.words(row, column))) } } }
    }

    private fun match(field: TextFieldState, words: String) {
        changeBetween(field.text.toString(), words)?.let { field.edit { replace(it.from, it.to, it.insert) } }
    }

    /** What a cell says, with the blanks that its field has at the edges and the note doesn't. */
    private fun inField(says: String, words: String) = if (says.isBlank()) words.ifEmpty { says } else says.takeWhile(Char::isWhitespace) + words + says.takeLastWhile(Char::isWhitespace)

    /** One writes in this piece now, or in this cell of it. */
    fun enter(id: Long, field: TextFieldState? = null, row: Int = -1, column: Int = -1) {
        chosen = null
        // From cell to cell it stays a grid, also when a cell has half of a pair of backticks now.
        if (field != null) laid.asGrid(id).let { if (it !== laid) { laid = it; isDirty = true } }
        writing = id
        cell = if (field == null) null else row to column
        cellField = field
    }

    fun leave(id: Long) {
        hear(id)
        if (writing == id) {
            caret = placeNow() ?: caret
            writing = null
            cell = null
            cellField = null
        }
        if (isDirty) isLeft = true
    }

    /** Where the caret is on the page. While it is on its way somewhere, there. */
    private fun spotNow(): Spot? {
        go?.takeIf { laid.indexOf(it.id) >= 0 }?.let { return it }
        val id = writing?.takeIf { laid.indexOf(it) >= 0 } ?: return stay?.takeIf { laid.indexOf(it.id) >= 0 }
        val (row, column) = cell ?: return Spot(id, field(id).selection.max)
        return Spot(id, cellField?.run { atInWords(text.toString(), selection.max) } ?: 0, row, column)
    }

    /** Where it stands in the note. */
    private fun placeNow(): Int? = spotNow()?.let(laid::placeOf)

    /**
     * These came from elsewhere and all count from the text as it is here. A word that is being composed belongs to the keyboard, and nothing may move under it.
     * False: not now, and nothing was changed.
     */
    fun takeIn(changes: List<Change>): Boolean {
        if (isPressed) return false
        writing?.let { id ->
            val before = laid.note
            hear(id)
            // Letters that nobody had heard of yet: what came doesn't count from this text any more.
            if (laid.note !== before) return false
            if (isComposing) { refusedAt = refusedAt ?: now(); return false }
        }
        refusedAt = null
        if (changes.isEmpty()) return true
        val before = spotNow()
        val isWritten = before != null && go == null && writing != null
        val item = before?.let(laid::itemOf)
        val field = if (!isWritten) null else if (before.isCell) cellField else fields[before.id]
        // The other end of what is selected; with one sign selected or none it is the caret itself.
        val other = if (field == null || before!!.isCell) null else laid.placeOf(Spot(before.id, field.selection.min))
        val was = before?.takeIf { it.isCell }?.let { laid.grid(it.id)?.words(it.row, it.column) }
        // The last one first, so each still counts from the text that it was made for.
        val all = changes.asReversed()
        caret = placeNow() ?: caret
        val (new, spot) = laid.with(all, before)
        laid = new
        all.forEach(::follow)
        isDirty = true
        undo.clear()
        canUndo = false
        if (spot == null || !isWritten || spot.id != before.id || spot.isCell != before.isCell) {
            // Its piece is another one now, or drawn in another way: the caret goes after it.
            if (before != null) { writing = writing?.takeIf { it == spot?.id && !before.isCell }; cell = null; cellField = null }
            matchAll()
            stay = null
            go = spot
            return true
        }
        if (laid.itemOf(spot) != item) stay = spot
        if (spot.isCell) {
            if (spot.row != before.row || spot.column != before.column) shifts[spot.id] = shiftOf(spot.id).let { it.first + spot.row - before.row to it.second + spot.column - before.column }
            cell = spot.row to spot.column
            val words = laid.grid(spot.id)!!.words(spot.row, spot.column)
            matchAll()
            if (words != was) field!!.edit { selection = TextRange((spot.at + asCharSequence().indexOfFirst { !it.isWhitespace() }.coerceAtLeast(0)).coerceAtMost(length)) }
        } else {
            matchAll()
            val from = other?.let { laid.shown(laid.indexOf(spot.id)).inField(all.fold(it) { at, change -> change.moved(at, laid.text) }) } ?: spot.at
            val now = if (field!!.selection.start <= field.selection.end) TextRange(minOf(from, spot.at), spot.at) else TextRange(spot.at, minOf(from, spot.at))
            if (field.selection != now) field.edit { selection = now }
        }
        return true
    }

    private fun goTo(place: Int) {
        val spot = laid.spotAt(place)
        caret = place
        if (kindOf(spot.id) == Kind.PICTURE) chosen = spot.id else go = spot
    }

    /** The pen: at the end of the words. Below a picture or a table there is always a line to write on. */
    fun toEnd() {
        if (writing == null) read()
        if (laid.pieces.last().kind != Kind.STRETCH) {
            val end = laid.text.length
            did(listOf(Change(end, end, if (laid.text.endsWith('\n')) endingAt(laid.text, 0) else endingAt(laid.text, 0).repeat(2))), false)
            read()
        }
        goTo(laid.text.length)
    }

    fun undo() {
        writing?.let { hear(it) }
        val changes = undo.undo()
        if (changes.isEmpty()) return
        play(changes)
        read()
        goTo(changes.last().run { from + insert.length })
    }

    /** The stretch that is written in; while nobody writes, the end of the note. */
    private fun stretch(): Long? {
        writing?.let { id -> return id.takeIf { kindOf(it) == Kind.STRETCH }?.also { hear(it) } }
        toEnd()
        return laid.ids.last().also { field(it).edit { selection = TextRange(length) } }
    }

    /** A press of the bar on the words of the field that is written in. */
    fun press(press: Press) {
        val id = stretch() ?: return
        val field = field(id)
        val now = press.on(field.text.toString(), field.selection.min, field.selection.max)
        field.edit {
            changeBetween(asCharSequence().toString(), now.text)?.let { replace(it.from, it.to, it.insert) }
            selection = TextRange(now.from, now.to)
        }
        hear(id, isTyped = false)
        if (writing == null) go = Spot(id, now.to)
    }

    /** Where the link goes that is being chosen; the sheet for it takes the caret away. */
    private var linking: Pair<Int, Int>? = null

    /** `isTyped`: by `[[`, which the link takes the place of. False: no link can stand there. */
    fun beginLink(isTyped: Boolean = false): Boolean {
        val id = stretch() ?: return false
        val shown = shown(laid.indexOf(id))
        linking = field(id).selection.let { shown.inNote(if (isTyped) it.min - 2 else it.min) to shown.inNote(it.max) }
        return true
    }

    /** The name of the chosen note, in place of what was selected. */
    fun link(target: String) {
        hearAll()
        val (from, to) = linking?.takeIf { it.second <= laid.text.length } ?: return
        linking = null
        val words = laid.text.substring(from, to).removePrefix("[[")
        val link = if (words.isBlank() || words.any { it in "\n[]|" }) "[[$target]]" else "[[$target|$words]]"
        if (!did(listOf(Change(from, to, link)), false)) return
        read()
        goTo(from + link.length)
    }

    /** Text on lines of its own under the line with the caret. The caret goes to `inside` of it. */
    private fun under(words: NoteText, inside: Int) {
        hearAll()
        val place = (placeNow() ?: caret ?: laid.text.length).coerceIn(0, laid.text.length)
        val n = laid.at(place)
        val piece = laid.pieces[n]
        val line = lineAt(laid.text, if (piece.kind == Kind.STRETCH) place else laid.pieces.fieldEnd(laid.text, n))
        val to = if (line.to > line.from && laid.text[line.to - 1] == '\r') line.to - 1 else line.to
        val hasWords = (line.from until to).any { !laid.text[it].isWhitespace() }
        val isUnder = line.from > 0 && lineAt(laid.text, line.from - 1).run { (from until this.to).any { !laid.text[it].isWhitespace() } }
        val end = endingAt(laid.text, to)
        val above = end.repeat(if (hasWords) 2 else if (isUnder) 1 else 0)
        if (did(listOf(Change(to, to, NoteText(above) + words + NoteText(end))), false)) {
            read()
            goTo(to + above.length + inside)
        }
    }

    fun newTable() = under(NoteText(Table.NEW.replace("\n", endingAt(laid.text, 0))), 0)

    /** On a line of its own; the caret goes under it. */
    fun put(picture: NotePicture) = under(NoteText("$PICTURE", listOf(Placed(0, picture))), 1 + endingAt(laid.text, 0).length)

    /** The picture and, when nothing else stands on it, its line. */
    fun removePicture(id: Long) {
        val n = laid.indexOf(id).takeIf { it >= 0 && laid.pieces[it].kind == Kind.PICTURE } ?: return
        hearAll()
        val piece = laid.pieces[n]
        val signs = laid.note.pictures.filter { it.at in piece.from until piece.to }.map(Placed::at)
        val isAlone = (piece.from until piece.to).all { it in signs || laid.text[it].isWhitespace() }
        chosen = null
        did(if (isAlone) listOf(Change(piece.from, piece.to, "")) else signs.asReversed().map { Change(it, it + 1, "") }, false)
        read()
        goTo(minOf(piece.from, laid.text.length))
    }

    /** A box is ticked by one sign of the text, also while nobody writes. */
    fun tick(id: Long, box: Int) {
        val field = field(id)
        val change = tick(field.text.toString(), lineAt(field.text, box)) ?: return
        field.edit { replace(change.from, change.to, change.insert); selection = originalSelection }
        hear(id, isTyped = false)
    }

    fun write(id: Long, row: Int, column: Int, words: String) {
        val change = laid.grid(id)?.takeIf { row < it.height && column < it.columns }?.write(row, column, words) ?: return
        inTable(id, listOf(change), true)
    }

    fun addRow() = inCell { id, table, row, column -> inTable(id, listOf(table.addRow(row)), false); go = Spot(id, Spot.END, row + 1, column) }
    fun addColumn() = inCell { id, table, row, column -> inTable(id, table.addColumn(column), false); go = Spot(id, Spot.END, row, column + 1) }

    /** The last one takes the table with it. */
    fun removeRow() = inCell { id, table, row, column ->
        val changes = table.removeRow(row) ?: return@inCell removeTable()
        inTable(id, changes, false)
        go = Spot(id, Spot.END, minOf(row, table.height - 2), column)
    }

    fun removeColumn() = inCell { id, table, row, column ->
        val changes = table.removeColumn(column) ?: return@inCell removeTable()
        inTable(id, changes, false)
        go = Spot(id, Spot.END, row, minOf(column, table.columns - 2))
    }

    fun removeTable() {
        val n = laid.indexOf(writing).takeIf { it >= 0 && laid.pieces[it].kind == Kind.TABLE } ?: return
        val piece = laid.pieces[n]
        writing = null
        cell = null
        did(listOf(Change(piece.from, piece.to, "")), false)
        read()
        goTo(minOf(piece.from, laid.text.length))
    }

    private inline fun inCell(what: (Long, Table, Int, Int) -> Unit) {
        val id = writing ?: return
        val table = laid.grid(id) ?: return
        val (row, column) = cell?.takeIf { it.first < table.height && it.second < table.columns } ?: return
        what(id, table, row, column)
    }

    private fun inTable(id: Long, changes: List<Change>, isTyped: Boolean) {
        val n = laid.indexOf(id)
        did(changes.map { Change(it.from + laid.pieces[n].from, it.to + laid.pieces[n].from, it.insert) }, isTyped, n)
        // The field that is written in may stand for another row now.
        if (!isTyped) matchAll()
    }

    /**
     * What a field can't do by itself with Backspace (`isBack`) or Delete. Behind a drawn mark: the mark goes. At the very start or end of the field: beside a table,
     * code or HTML the caret only goes there, a picture is chosen first and goes with the second press; between two stretches the line's end between them goes.
     * True: it was such a case.
     */
    fun overEdge(isBack: Boolean): Boolean {
        val id = writing ?: return false
        val field = field(id)
        if (laid.grid(id) != null || field.selection.length > 0) return false
        if (isBack && kindOf(id) == Kind.STRETCH) withoutMark(field.text.toString(), field.selection.start)?.let { now ->
            field.edit { replace(now.from, field.selection.start, ""); selection = TextRange(now.from) }
            hear(id, isTyped = false)
            return true
        }
        if (field.selection.start != if (isBack) 0 else field.text.length) return false
        hear(id)
        val n = laid.indexOf(id)
        val other = laid.pieces.getOrNull(if (isBack) n - 1 else n + 1) ?: return false
        if (other.kind == Kind.PICTURE) {
            val picture = laid.ids[if (isBack) n - 1 else n + 1]
            if (chosen == picture) removePicture(picture) else chosen = picture
            return true
        }
        val first = if (isBack) n - 1 else n
        val end = laid.pieces.fieldEnd(laid.text, first)
        if (laid.pieces[first].kind == Kind.STRETCH && laid.pieces[first + 1].kind == Kind.STRETCH || laid.pieces[first + 1].isMore) {
            did(listOf(Change(end, laid.pieces[first].to, "")), false)
            read()
            goTo(end)
        } else goTo(if (isBack) maxOf(other.from, end - 1).let { if (other.kind == Kind.TABLE) it else end } else other.from)
        return true
    }
}
