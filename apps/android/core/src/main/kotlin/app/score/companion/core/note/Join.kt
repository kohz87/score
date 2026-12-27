package app.score.companion.core.note

/**
 * What one side did to a text and what the other did to the same text, in one. Null: they changed the same lines, or lines without an unchanged one between them, and
 * the person has to choose. A table counts as one line. Both sides alike: whichever is `one` and which `other`, the same comes out.
 */
fun joined(base: NoteText, one: NoteText, other: NoteText): NoteText? {
    if (one.isSame(base) || one.isSame(other)) return other
    if (other.isSame(base)) return one
    val (lines, ones, others) = listOf(base, one, other).map(::Lines)
    val left = hunksOf(lines.words, ones.words)
    val right = hunksOf(lines.words, others.words)
    val all = mutableListOf<NoteText>()
    var at = 0
    var i = 0
    var j = 0
    fun unchangedUpTo(end: Int) {
        // Where only the end of a line is another one, the side that changed it counts.
        for (n in at until end) {
            val (was, now) = lines[n] to ones[n + left.shift(i)]
            all += if (now.isSame(was)) others[n + right.shift(j)] else now
        }
    }
    while (i < left.size || j < right.size) {
        val a = left.getOrNull(i)
        val b = right.getOrNull(j)
        if (a != null && b != null && a.from <= b.to && b.from <= a.to) {
            val (new, same) = ones.from(a) to others.from(b)
            if (a.from != b.from || a.to != b.to || new.size != same.size || new.indices.any { !new[it].isSame(same[it]) }) return null
            unchangedUpTo(a.from)
            all += new
            at = a.to
            i++
            j++
        } else if (b == null || (a != null && a.from < b.from)) {
            unchangedUpTo(a!!.from)
            all += ones.from(a)
            at = a.to
            i++
        } else {
            unchangedUpTo(b.from)
            all += others.from(b)
            at = b.to
            j++
        }
    }
    unchangedUpTo(lines.size)
    return all.together()
}

/** What makes `new` of `old`, line by line, so that a place that didn't change isn't touched. All count from `old`. */
fun changesBetween(old: NoteText, new: NoteText): List<Change> = between(Lines(old), Lines(new), old, new)

private fun between(a: Lines, b: Lines, old: NoteText, new: NoteText): List<Change> {
    if (old.isSame(new)) return emptyList()
    return hunksOf(a.exact, b.exact).mapNotNull { hunk ->
        // At the end of the text the line's end before the change goes with it, elsewhere the one behind it.
        val isLast = hunk.to == a.size
        val from = if (!isLast) a.start(hunk.from) else if (hunk.from == 0 || hunk.newFrom == 0) 0 else a.end(hunk.from - 1)
        val newFrom = if (!isLast) b.start(hunk.newFrom) else if (hunk.from == 0 || hunk.newFrom == 0) 0 else b.end(hunk.newFrom - 1)
        val to = if (isLast) old.text.length else a.start(hunk.to)
        val newTo = if (isLast) new.text.length else b.start(hunk.newTo)
        changeBetween(old.part(from, to), new.part(newFrom, newTo), from)
    }
}

/**
 * The same, word by word: for a text with a caret in it, which would be moved to the end of a longer change. Also in a table, each line by itself: as one line it
 * would be another one as soon as somebody fills the blank line above it.
 */
fun wordsBetween(old: NoteText, new: NoteText): List<Change> = between(Lines(old, hasTables = false), Lines(new, hasTables = false), old, new).flatMap { line ->
    finer(old.part(line.from, line.to), line.words, line.from, ::linesOf).flatMap { finer(old.part(it.from, it.to), it.words, it.from, ::wordsOf) }
}

private fun finer(old: NoteText, new: NoteText, at: Int, partsOf: (NoteText) -> List<NoteText>): List<Change> {
    val (a, b) = partsOf(old) to partsOf(new)
    fun starts(all: List<NoteText>) = all.runningFold(0) { sum, one -> sum + one.text.length }
    val (from, to) = starts(a) to starts(b)
    fun told(all: List<NoteText>) = all.map { one -> one.text + one.pictures.joinToString("") { "${0.toChar()}${it.picture.type} ${it.picture.bytes}" } }
    return hunksOf(told(a), told(b)).mapNotNull { changeBetween(old.part(from[it.from], from[it.to]), new.part(to[it.newFrom], to[it.newTo]), at + from[it.from]) }
}

private fun linesOf(note: NoteText): List<NoteText> = cut(note) { note.text[it - 1] == '\n' }
private fun wordsOf(note: NoteText): List<NoteText> = cut(note) { !note.text[it - 1].isOfWord() || !note.text[it].isOfWord() }
private fun Char.isOfWord() = isLetterOrDigit() || isSurrogate()

private inline fun cut(note: NoteText, isBetween: (Int) -> Boolean): List<NoteText> {
    val places = listOf(0) + (1..<note.text.length).filter(isBetween) + note.text.length
    return if (note.text.isEmpty()) emptyList() else places.zipWithNext { from, to -> note.part(from, to) }
}

private fun List<NoteText>.together(): NoteText {
    val text = StringBuilder()
    val pictures = mutableListOf<Placed>()
    forEachIndexed { n, line ->
        if (n > 0) text.append('\n')
        line.pictures.mapTo(pictures) { it.copy(at = it.at + text.length) }
        text.append(line.text)
    }
    return NoteText(text.toString(), pictures)
}

/** A note as lines without their ends; with `hasTables` a table is one of them. A text that ends with a line's end has an empty line behind it. */
private class Lines(private val note: NoteText, hasTables: Boolean = true) {
    private val starts = mutableListOf<Int>()
    private val ends = mutableListOf<Int>()

    init {
        val text = note.text
        val tables = if (!hasTables) emptyMap() else piecesOf(note, text.length + 1).filter { it.kind == Kind.TABLE }.associate { it.from to it.to }
        var at = 0
        while (at <= text.length) {
            val table = tables[at]
            val end = when {
                table == null -> text.indexOf('\n', at).let { if (it < 0) text.length else it }
                text[table - 1] == '\n' -> table - 1
                else -> table
            }
            starts += at
            ends += end
            at = end + 1
        }
    }

    val size: Int get() = starts.size
    fun start(n: Int) = starts[n]
    fun end(n: Int) = ends[n]
    operator fun get(n: Int): NoteText = note.part(starts[n], ends[n])
    fun from(hunk: Hunk): List<NoteText> = (hunk.newFrom until hunk.newTo).map(::get)

    /** To compare lines by: which picture stands there counts, how the line ends doesn't. */
    val words: List<String> by lazy { exact.map { it.replace("\r\n", "\n").removeSuffix("\r") } }
    val exact: List<String> by lazy {
        starts.indices.map { n ->
            val pictures = note.pictures.filter { it.at in starts[n] until ends[n] }
            pictures.joinToString("") { "${it.at - starts[n]} ${it.picture.type} ${it.picture.bytes}${0.toChar()}" } + note.text.substring(starts[n], ends[n])
        }
    }
}

/** The lines `from` to `to` gave way to the new side's lines `newFrom` to `newTo`. */
private class Hunk(val from: Int, val to: Int, val newFrom: Int, val newTo: Int)

/** How much further a line that didn't change stands on the new side, once `n` hunks are behind it. */
private fun List<Hunk>.shift(n: Int): Int = if (n == 0) 0 else this[n - 1].let { it.newTo - it.to }

/** More lines than this apart: all between the first and the last change counts as changed. */
private const val MOST_APART = 600

/** The fewest lines out and in (Myers). In order, with at least one unchanged line between two. */
private fun hunksOf(old: List<String>, new: List<String>): List<Hunk> {
    val shorter = minOf(old.size, new.size)
    var start = 0
    while (start < shorter && old[start] == new[start]) start++
    var end = 0
    while (end < shorter - start && old[old.size - 1 - end] == new[new.size - 1 - end]) end++
    val n = old.size - start - end
    val m = new.size - start - end
    if (n == 0 && m == 0) return emptyList()
    val whole = listOf(Hunk(start, start + n, start, start + m))
    if (n == 0 || m == 0) return whole
    val most = minOf(n + m, MOST_APART)
    val far = IntArray(2 * most + 2)
    val before = ArrayList<IntArray>()
    for (d in 0..most) {
        before += far.copyOf()
        for (k in -d..d step 2) {
            var x = if (k == -d || (k != d && far[k - 1 + most] < far[k + 1 + most])) far[k + 1 + most] else far[k - 1 + most] + 1
            while (x < n && x - k < m && old[start + x] == new[start + x - k]) x++
            far[k + most] = x
            if (x >= n && x - k >= m) return wayBack(before, d, n, m, most).map { Hunk(it.from + start, it.to + start, it.newFrom + start, it.newTo + start) }
        }
    }
    return whole
}

private fun wayBack(before: List<IntArray>, rounds: Int, n: Int, m: Int, zero: Int): List<Hunk> {
    val hunks = ArrayDeque<Hunk>()
    var x = n
    var y = m
    for (d in rounds downTo 1) {
        val far = before[d]
        val k = x - y
        val isNew = k == -d || (k != d && far[k - 1 + zero] < far[k + 1 + zero])
        x = far[(if (isNew) k + 1 else k - 1) + zero]
        y = x - (if (isNew) k + 1 else k - 1)
        val one = if (isNew) Hunk(x, x, y, y + 1) else Hunk(x, x + 1, y, y)
        val next = hunks.firstOrNull()
        if (next != null && next.from == one.to && next.newFrom == one.newTo) hunks[0] = Hunk(one.from, next.to, one.newFrom, next.newTo) else hunks.addFirst(one)
    }
    return hunks
}
