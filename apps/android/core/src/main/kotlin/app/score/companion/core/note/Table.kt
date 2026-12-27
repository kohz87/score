package app.score.companion.core.note

/** One cell: its words from `from` to `to`, and the room between its two pipes, `left` to `right`. */
class Cell(val from: Int, val to: Int, val left: Int, val right: Int)

/** The blanks at a cell's edges are only in its field: where sign `at` of the field stands in the cell's words. */
fun atInWords(field: String, at: Int): Int = (at - field.indexOfFirst { !it.isWhitespace() }.coerceAtLeast(0)).coerceIn(0, field.trim().length)

/** The cells of one line. A pipe behind a backslash is a word of its cell. */
internal fun cellsOf(line: String): List<Cell> {
    val start = line.indexOfFirst { it != ' ' && it != '\t' }
    if (start < 0) return emptyList()
    val cells = mutableListOf<Cell>()
    var left = if (line[start] == '|') start + 1 else start
    for (i in left..line.length) {
        val isEnd = i == line.length
        if (!isEnd && (line[i] != '|' || line[i - 1] == '\\')) continue
        if (isEnd && cells.isNotEmpty() && line.substring(left).isBlank()) break
        var from = left
        while (from < i && line[from].isWhitespace()) from++
        var to = i
        while (to > from && line[to - 1].isWhitespace()) to--
        // An empty cell's words go behind its first blank.
        if (from == i && i > left) { from = left + 1; to = from }
        cells += Cell(from, to, left, i)
        left = i + 1
    }
    return cells
}

/** A table whose rows all have as many cells as its head. Any other stays as it is written (`of` gives null) and is never put right. */
class Table private constructor(private val raw: String, private val lines: List<IntRange>, private val rows: List<List<Cell>>) {
    val columns: Int get() = rows[0].size
    val height: Int get() = rows.size

    fun words(row: Int, column: Int): String = rows[row][column].let { raw.substring(it.from, it.to).replace("\\|", "|") }

    /** Row and column of the cell at `place`, or of the last one before it. */
    fun cellAt(place: Int): Pair<Int, Int> {
        val row = rows.indexOfLast { it[0].left <= place }.coerceAtLeast(0)
        return row to rows[row].indexOfLast { it.left <= place }.coerceAtLeast(0)
    }

    fun has(row: Int, column: Int): Boolean = row in 0..<height && column in 0..<columns

    /** Where sign `at` of a cell's words stands in the table. */
    fun place(row: Int, column: Int, at: Int): Int = walk(rows[row][column]) { _, shown -> shown < at }.first

    /** How many signs of the cell's words stand before `place`. */
    fun at(row: Int, column: Int, place: Int): Int = walk(rows[row][column]) { now, _ -> now < place }.second

    private inline fun walk(cell: Cell, isBefore: (Int, Int) -> Boolean): Pair<Int, Int> {
        var place = cell.from
        var shown = 0
        while (place < cell.to && isBefore(place, shown)) {
            place += if (raw.startsWith("\\|", place)) 2 else 1
            shown++
        }
        return place to shown
    }

    /** The smallest change; what somebody else wrote beside it in the cell isn't touched. Null: the cell says this already. */
    fun write(row: Int, column: Int, words: String): Change? {
        val now = words.replace(LINES, " ").trim()
        if (now == words(row, column)) return null
        val cell = rows[row][column]
        // A backslash at the end would take the pipe behind it into the cell.
        val apart = if (now.endsWith('\\') && cell.to == cell.right) " " else ""
        return changeBetween(NoteText(raw.substring(cell.from, cell.to)), NoteText(now.replace("|", "\\|") + apart), cell.from)
    }

    /** Below row `row`; below the head it goes under the dashes. */
    fun addRow(row: Int): Change {
        val at = lines[row + 1].last + 1
        return Change(at, at, endingAt(raw, 0) + "|" + "  |".repeat(columns))
    }

    /** The row goes. When it was the head, the row below it becomes the head. Null: there is no other row, so the table itself has to go. */
    fun removeRow(row: Int): List<Change>? {
        if (height < 2) return null
        val gone = lines[if (row == 0) 2 else row + 1]
        val line = Change(lines[if (row == 0) 1 else row].last + 1, gone.last + 1, "")
        return if (row > 0) listOf(line) else listOf(line, Change(0, lines[0].last + 1, raw.substring(gone)))
    }

    /** The last line first. Null: there is no other column. */
    fun removeColumn(column: Int): List<Change>? = if (columns < 2) null else lines.indices.reversed().map { n ->
        val line = lines[n]
        val cell = if (n == 1) cellsOf(raw.substring(line))[column] else rows[maxOf(0, n - 1)][column]
        val start = if (n == 1) line.first else 0
        // Two columns without pipes at the sides: a line without any would be no table's.
        val pipe = if (columns == 2 && raw.substring(line).trim().let { !it.startsWith('|') }) "|" else ""
        if (cell.right + start > line.last) Change(cell.left + start - 1, cell.right + start, pipe) else Change(cell.left + start, cell.right + start + 1, pipe)
    }

    /** Right of `column`: one change for each line, the last line first. */
    fun addColumn(column: Int): List<Change> = lines.indices.reversed().map { n ->
        val line = lines[n]
        val isRule = n == 1
        val right = if (isRule) cellsOf(raw.substring(line))[column].right + line.first else rows[maxOf(0, n - 1)][column].right
        val new = if (isRule) " --- |" else "  |"
        if (right <= line.last) Change(right + 1, right + 1, new) else Change(right, right, "|$new")
    }

    companion object {
        private val LINES = Regex("[\\r\\n]+")
        const val NEW = "|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |"

        /** `isWritten`: somebody writes in it, and half of a pair of backticks may stand there. */
        fun of(raw: String, isWritten: Boolean = false): Table? {
            val lines = mutableListOf<IntRange>()
            var at = 0
            while (at < raw.length) {
                val end = raw.indexOf('\n', at).let { if (it < 0) raw.length else it }
                lines += at until (if (end > at && raw[end - 1] == '\r') end - 1 else end)
                at = end + 1
            }
            if (lines.size < 2) return null
            val cells = lines.map { line -> cellsOf(raw.substring(line)).map { Cell(it.from + line.first, it.to + line.first, it.left + line.first, it.right + line.first) } }
            val rows = listOf(cells[0]) + cells.drop(2)
            if (cells[0].isEmpty() || cells.any { it.size != cells[0].size }) return null
            // A pipe inside code: readers of Markdown don't agree on it.
            if (!isWritten && rows.any { row -> row.any { cell -> raw.substring(cell.from, cell.to).count { it == '`' } % 2 == 1 } }) return null
            return Table(raw, lines, rows)
        }
    }
}
