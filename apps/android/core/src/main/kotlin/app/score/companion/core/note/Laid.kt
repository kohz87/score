package app.score.companion.core.note

/** Where one writes: before sign `at` of what the field of piece `id` shows, or, in a grid, of its cell in `row` and `column`. */
data class Spot(val id: Long, val at: Int, val row: Int = -1, val column: Int = -1) {
    val isCell: Boolean get() = row >= 0

    companion object {
        /** As `at`: behind the last sign. */
        const val END = Int.MAX_VALUE
    }
}

/**
 * The text and its pieces, always of the same moment. A piece keeps its id, and with it its field, as long as it stays.
 *
 * One rule says where letters go: the caret is a place in the text. Every change moves it (`Change.moved`), and the field, or the cell, is found by it anew.
 * And what one writes in stays what it is, a grid or a field, until it is left: nothing is taken from under a keyboard. Only when somebody else's change leaves
 * no such grid does its text go on in a field, at the same place.
 */
class Laid private constructor(val note: NoteText, val pieces: List<Piece>, val ids: List<Long>, private val last: Long, private val grids: Set<Long>) {
    val text: String get() = note.text
    /** Asked several times for each letter. */
    private val tables = HashMap<Long, Table?>()

    fun indexOf(id: Long?): Int = ids.indexOf(id)
    fun shown(n: Int) = Shown(text, pieces[n].from, pieces.fieldEnd(text, n))
    /** The table that piece `id` is drawn as; null: it is a field, or a picture. */
    fun grid(id: Long): Table? = if (id !in grids) null else tables.getOrPut(id) { indexOf(id).takeIf { it >= 0 }?.let { tableIn(pieces, it, true) } }

    private fun tableIn(all: List<Piece>, n: Int, isWritten: Boolean): Table? {
        val piece = all[n]
        if (piece.kind != Kind.TABLE || note.hasPicture(piece.from, piece.to)) return null
        return Table.of(text.substring(piece.from, all.fieldEnd(text, n)), isWritten)
    }

    /** The pieces of the same long code. */
    fun partsOf(id: Long): IntRange = indexOf(id).let { n -> (n downTo 0).first { !pieces[it].isMore }..(n + 1..pieces.size).first { it == pieces.size || !pieces[it].isMore } - 1 }
    /** Which one it is in the page's list, whose first is what stands over the text. A table has one for each row. */
    fun itemOf(spot: Spot): Int = 1 + maxOf(spot.row, 0) + ids.take(indexOf(spot.id)).sumOf { grid(it)?.height ?: 1 }

    /** The piece that has this place in its field. */
    fun at(place: Int): Int = pieces.at(place)

    fun placeOf(spot: Spot): Int? {
        val n = indexOf(spot.id).takeIf { it >= 0 } ?: return null
        if (!spot.isCell) return shown(n).run { inNote(spot.at.coerceIn(0, text.length)) }
        return grid(spot.id)?.takeIf { it.has(spot.row, spot.column) }?.let { pieces[n].from + it.place(spot.row, spot.column, spot.at) }
    }

    /** Of a picture: its line. */
    fun spotAt(place: Int): Spot = spotIn(at(place), place)

    /** The nearest in piece `n`. */
    private fun spotIn(n: Int, place: Int): Spot {
        val table = grid(ids[n]) ?: return Spot(ids[n], shown(n).inField(place))
        val (row, column) = table.cellAt(place - pieces[n].from)
        return Spot(ids[n], table.at(row, column, place - pieces[n].from), row, column)
    }

    /** After a letter or a press: the piece it happened in grows or shrinks, whatever is written there. `within`: whose field said it; `held`: keeps its id. */
    fun on(change: Change, within: Int? = null, held: Long? = null): Laid {
        val first = within ?: pieces.first(change)
        val after = pieces.after(change, first)
        val gone = pieces.size - after.size
        if (gone == 0) return Laid(note.on(change), after, ids, last, grids)
        val met = ids.subList(first, first + gone + 1)
        return Laid(note.on(change), after, ids.subList(0, first) + (held?.takeIf { it in met } ?: (last + 1)) + ids.subList(first + gone + 1, ids.size), last + 1, grids - met.toSet())
    }

    /**
     * After changes from elsewhere, to be done in this order; and where the caret is then. `writing`: where it is now. Its piece keeps its id unless nothing is
     * left of it.
     */
    fun with(changes: List<Change>, writing: Spot?): Pair<Laid, Spot?> {
        val place = writing?.let(::placeOf)
        val new = changes.fold(this) { laid, change -> laid.on(change, held = writing?.id) }
        if (place == null) return new.read() to null
        val at = changes.fold(place) { at, change -> change.moved(at, text) }
        val laid = new.read(writing, at, pieces[indexOf(writing.id)].kind)
        // When its last line went, the caret stands behind the one above rather than in what follows.
        return laid to laid.indexOf(writing.id).let { n -> if (n < 0 || at !in laid.pieces[n].from..laid.pieces[n].to) laid.spotAt(at) else laid.spotIn(n, at) }
    }

    /** The note read anew into pieces. `writing`: one writes there now, and that piece stays as it is, sign by sign. */
    fun read(writing: Spot? = null): Laid = indexOf(writing?.id).let { n -> if (n < 0) read(null, 0, Kind.STRETCH) else read(writing, pieces[n].from, pieces[n].kind, stays = true) }

    /** `kind`: what one writes in was. */
    private fun read(writing: Spot?, place: Int, kind: Kind, stays: Boolean = false): Laid {
        val cuts = pieces.indices.filter { it > 0 && (pieces[it].isMore || pieces[it].kind == Kind.STRETCH && pieces[it - 1].kind == Kind.STRETCH) }.map { pieces[it].from }
        var tiles = piecesOf(note, before = cuts)
        // A grid that is written in is one while its lines have the same cells, whatever else is in them.
        val own = if (stays || writing?.isCell != true) null else listOf(place, maxOf(0, place - 1)).map(tiles::at).find { tableIn(tiles, it, true) != null }?.let(tiles::get)
        val isGrid = tiles.indices.mapTo(HashSet()) { n -> if (tiles[n] == own || tableIn(tiles, n, false) != null) tiles[n].from else -1 }
        tiles = tiles.flatMap { if (it.from in isGrid) listOf(it) else inParts(it, cuts) }
        var held: Piece? = null
        if (stays) {
            held = line(pieces[indexOf(writing!!.id)])
            if (held != null) {
                tiles = tiles.around(held)
                // The last field shows its last line's end, the others don't: the last one it stays, or not.
                val isLast = writing.id == ids.last()
                if (held.to == text.length && isLast != (tiles.last() === held)) tiles = if (isLast) tiles.dropLast(1) else tiles + Piece(Kind.STRETCH, held.to, held.to)
                if (writing.isCell) isGrid += held.from else isGrid -= held.from
            }
        } else if (writing != null) {
            val here = tiles[tiles.at(place)]
            val isAlike = here.kind != Kind.PICTURE && here.from !in isGrid && (here.kind == Kind.STRETCH) == (kind == Kind.STRETCH)
            held = own ?: if (isAlike) here else line(pieces[indexOf(writing.id)].copy(kind = kind))
            if (held != null && held !== here && held !== own) { tiles = tiles.around(held); isGrid -= held.from }
        }
        val known = pieces.zip(ids).filterNot { (_, id) -> held != null && id == writing?.id }.toMap()
        var next = last
        val new = tiles.map { if (it === held) writing!!.id else known[it] ?: ++next }
        return Laid(note, tiles, new, next, tiles.indices.filter { tiles[it].kind == Kind.TABLE && tiles[it].from in isGrid }.mapTo(HashSet()) { new[it] })
    }

    /** One goes from cell to cell: it stays the grid that it was. */
    fun asGrid(id: Long): Laid = indexOf(id).let { n -> if (id in grids || n < 0 || tableIn(pieces, n, true) == null) this else Laid(note, pieces, ids, last, grids + id) }

    /** With its whole first and last line. Null: nothing is left of it, and something else follows. */
    private fun line(piece: Piece): Piece? {
        if (piece.from == piece.to && piece.to < text.length) return null
        val from = if (piece.from == 0) 0 else text.lastIndexOf('\n', piece.from - 1) + 1
        val to = if (piece.to > from && text[piece.to - 1] == '\n') piece.to else text.indexOf('\n', piece.to).let { if (it < 0) text.length else it + 1 }
        return Piece(piece.kind, from, to)
    }

    /** Long code, or a table that is no grid, is several fields, so that a letter lays out little. */
    private fun inParts(piece: Piece, cuts: List<Int>): List<Piece> {
        if (piece.kind == Kind.STRETCH || piece.kind == Kind.PICTURE || piece.to - piece.from < 2 * PART) return listOf(piece)
        val parts = mutableListOf<Piece>()
        var from = piece.from
        while (from < piece.to) {
            val known = cuts.cutAfter(from, PART)?.takeIf { it < piece.to && text[it - 1] == '\n' }
            val to = known ?: if (piece.to - from < 2 * PART) piece.to else text.indexOf('\n', from + PART).let { if (it < 0 || it >= piece.to) piece.to else it + 1 }
            parts += Piece(if (piece.kind == Kind.TABLE) Kind.CODE else piece.kind, from, to, isMore = from > piece.from)
            from = to
        }
        return parts
    }

    companion object {
        private const val PART = 1_500

        fun of(note: NoteText): Laid = Laid(note, listOf(Piece(Kind.STRETCH, 0, note.text.length)), listOf(0), 0, emptySet()).read()
    }
}

private fun List<Piece>.at(place: Int): Int = indexOfFirst { place in it.from..<it.to }.let { if (it < 0) lastIndex else it }

private fun NoteText.hasPicture(from: Int, to: Int) = pictures.any { it.at in from until to }

/** The same pieces with `own` in the place of what it covers. */
private fun List<Piece>.around(own: Piece): List<Piece> {
    fun part(piece: Piece, from: Int, to: Int) =
        if (from == piece.from && to == piece.to) piece else Piece(if (piece.kind == Kind.TABLE) Kind.CODE else piece.kind, from, to, isMore = from > piece.from || piece.isMore)
    val before = filter { it.from < own.from }.map { part(it, it.from, minOf(it.to, own.from)) }
    val after = filter { it.to > own.to || (it.from == own.to && own.kind != Kind.STRETCH) }.map { part(it, maxOf(it.from, own.to), it.to) }
    return before + own + after
}
