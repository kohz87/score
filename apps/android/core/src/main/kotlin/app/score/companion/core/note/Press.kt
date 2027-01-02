package app.score.companion.core.note

/** The text of a field after a press or a key, and what is selected then. */
data class Edited(val text: String, val from: Int, val to: Int = from)

/** What the bar can do to the words of a field. */
enum class Press {
    BOX, HEADING, LIST, BOLD, ITALIC, LINK, TAG;

    fun on(text: String, from: Int, to: Int): Edited = when (this) {
        BOX -> lines(text, from, to, "- [ ] ") { it.kind == LineKind.BOX }
        HEADING -> lines(text, from, to, "## ") { it.kind == LineKind.HEADING }
        LIST -> lines(text, from, to, "- ") { it.kind == LineKind.BULLET }
        BOLD -> around(text, from, to, "**", "**")
        ITALIC -> around(text, from, to, "*", "*")
        LINK -> around(text, from, to, "[[", "]]")
        TAG -> hash(text, from, to)
    }
}

/** The box of this line, ticked or not any more: one sign. */
fun tick(text: String, line: Line): Change? {
    if (line.kind != LineKind.BOX) return null
    val at = text.indexOf('[', line.from) + 1
    return Change(at, at + 1, if (line.isDone) " " else "x")
}

/** Every selected line gets the mark in place of its own; when all have it, it goes. Blank lines between others stay blank. */
private fun lines(text: String, from: Int, to: Int, mark: String, has: (Line) -> Boolean): Edited {
    val all = mutableListOf<Line>()
    var at = from
    do { lineAt(text, at).let { all += it; at = it.to + 1 } } while (at <= to)
    val own = all.filter { it.to > it.from }.ifEmpty { all }
    val isOff = own.all(has)
    var now = text
    var start = from
    var end = to
    for (line in own.asReversed()) {
        val blanks = if (line.kind == LineKind.PLAIN || line.kind == LineKind.HEADING) "" else text.substring(line.from, line.words).takeWhile { it == ' ' || it == '\t' }
        val new = blanks + if (isOff) "" else mark
        now = now.replaceRange(line.from, line.words, new)
        fun moved(place: Int) = if (place >= line.words) place + new.length - (line.words - line.from) else if (place >= line.from) line.from + new.length else place
        start = moved(start)
        end = moved(end)
    }
    return Edited(now, start, end)
}

/** Around the selected words, or the word at the caret; when the marks are there already, they go. A selection over several lines: each line by itself. */
private fun around(text: String, from: Int, to: Int, open: String, close: String): Edited {
    if (from == to) {
        val line = lineAt(text, from)
        var start = from
        var end = to
        while (start > line.words && text[start - 1].isLetterOrDigit()) start--
        while (end < line.to && text[end].isLetterOrDigit()) end++
        // At a word's edge the caret isn't in it.
        if (start == from || end == from) { start = from; end = from }
        val (now, moved) = switched(text, start, end, open, close)
        return Edited(now, moved.first + from - start)
    }
    var now = text
    var first = from
    var last = to
    var at = to
    while (true) {
        val line = lineAt(text, at)
        var start = maxOf(from, minOf(line.words, to))
        var end = minOf(to, line.to)
        while (start < end && text[start].isWhitespace()) start++
        while (end > start && text[end - 1].isWhitespace()) end--
        if (start < end) {
            val (new, moved) = switched(now, start, end, open, close)
            // What was selected behind this line moves by what the line grew.
            last = if (line.to >= to) moved.last else last + new.length - now.length
            if (line.from <= from) first = moved.first
            now = new
        }
        if (line.from <= from) return Edited(now, first, maxOf(first, last))
        at = line.from - 1
    }
}

/** A # before the word at the caret or before what is selected; or it goes. */
private fun hash(text: String, from: Int, to: Int): Edited {
    val line = lineAt(text, from)
    var start = maxOf(from, line.words)
    while (start > line.words && !text[start - 1].isWhitespace()) start--
    if (start < line.to && text[start] == '#') return Edited(text.removeRange(start, start + 1), maxOf(start, from - 1), maxOf(start, to - 1))
    return Edited(text.substring(0, start) + "#" + text.substring(start), maxOf(from, line.words) + 1, maxOf(to, line.words) + 1)
}

/** The text, and where the words stand in it (`last`: behind them). */
private fun switched(text: String, from: Int, to: Int, open: String, close: String): Pair<String, IntRange> {
    if (open[0] == '*') return starred(text, from, to, open.length)
    var start = from
    var end = to
    // The marks may be selected with the words.
    if (end - start >= open.length && text.startsWith(open, start)) start += open.length
    if (end - start >= close.length && text.startsWith(close, end - close.length)) end -= close.length
    if (start >= open.length && text.startsWith(open, start - open.length) && text.startsWith(close, end)) {
        return text.removeRange(end, end + close.length).removeRange(start - open.length, start) to (start - open.length..end - open.length)
    }
    return text.substring(0, from) + open + text.substring(from, to) + close + text.substring(to) to (from + open.length..to + open.length)
}

/** One star is thin, two are bold, three both: how many stand around the words says which of them is on. */
private fun starred(text: String, from: Int, to: Int, count: Int): Pair<String, IntRange> {
    var start = from
    var end = to
    // The stars may be selected with the words.
    while (start < end && text[start] == '*') start++
    while (start < end && text[end - 1] == '*') end--
    var before = 0
    while (start - before > 0 && text[start - before - 1] == '*') before++
    var after = 0
    while (end + after < text.length && text[end + after] == '*') after++
    val all = minOf(before, after)
    if (if (count == 2) all >= 2 else all % 2 == 1) return text.removeRange(end, end + count).removeRange(start - count, start) to (start - count..end - count)
    val stars = "*".repeat(count)
    return text.substring(0, start) + stars + text.substring(start, end) + stars + text.substring(end) to (start + count..end + count)
}

/** Backspace right behind a mark that is drawn takes the mark whole. Null: the caret isn't there. */
fun withoutMark(text: String, caret: Int): Edited? = lineAt(text, caret).takeIf { it.isWhole && it.words == caret }?.let { Edited(text.removeRange(it.from, caret), it.from) }

/**
 * Enter goes on with a list, or ends it on an empty item. `after` is what the field says once the line's end was typed, `caret` where it stands then.
 * Null: nothing more to do.
 */
fun afterEnter(before: String, after: String, caret: Int): Edited? {
    if (caret !in 1..after.length || after[caret - 1] != '\n' || after.count { it == '\n' } != before.count { it == '\n' } + 1) return null
    val line = lineAt(after, caret - 1)
    if (line.kind == LineKind.PLAIN || line.kind == LineKind.HEADING) return null
    if (line.words == line.to && lineAt(after, caret).to == caret) return Edited(after.removeRange(line.from, caret), line.from)
    val mark = after.substring(line.from, line.words)
    val next = when (line.kind) {
        LineKind.BOX -> mark.trimEnd().dropLast(3) + "[ ] "
        LineKind.NUMBER -> mark.trim().dropLast(1).let { mark.replace(it, (it.toLong() + 1).toString()) }
        else -> mark
    }
    return Edited(after.substring(0, caret) + next + after.substring(caret), caret + next.length)
}
