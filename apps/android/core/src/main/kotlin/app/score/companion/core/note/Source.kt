package app.score.companion.core.note

import app.score.companion.core.talk.Enclosed
import kotlinx.serialization.Serializable

/** Stands in the phone's text for a picture. Only the list beside the text says which signs are pictures: a note may hold this sign as a letter too. */
val PICTURE = 0xFFFC.toChar()

/**
 * One picture inside a note; its bytes never travel with the text. `n`: Score's number for it in the text that has the etag of the last reading.
 * `file`: where its bytes lie in the phone's vault, for one that was put in here.
 */
@Serializable
data class NotePicture(val alt: String = "", val type: String = "", val bytes: Long = 0, val n: Int = 0, val file: Enclosed? = null) {
    /** The same picture, whether Score told of it or the phone put it in. */
    fun isSame(other: NotePicture): Boolean = type == other.type && bytes == other.bytes
}

@Serializable
data class Placed(val at: Int, val picture: NotePicture)

/** A note's text as the phone has it: each picture is one sign, and `pictures` says where, in order. */
@Serializable
data class NoteText(val text: String = "", val pictures: List<Placed> = emptyList()) {
    fun part(from: Int, to: Int) = NoteText(text.substring(from, to), if (pictures.isEmpty()) pictures else pictures.filter { it.at in from until to }.map { it.copy(at = it.at - from) })

    fun on(change: Change): NoteText {
        val new = change.pictures.map { it.copy(at = it.at + change.from) }
        if (pictures.isEmpty()) return NoteText(change.on(text), new)
        return NoteText(change.on(text), pictures.filter { it.at < change.from } + new + pictures.filter { it.at >= change.to }.map { it.copy(at = it.at + change.more) })
    }

    /** Changes that all count from this text, in order. */
    fun on(changes: List<Change>): NoteText = changes.asReversed().fold(this) { note, change -> note.on(change) }

    operator fun plus(more: NoteText) = NoteText(text + more.text, pictures + more.pictures.map { it.copy(at = it.at + text.length) })

    /** Those of this phone stay its own when Score tells of them: their bytes lie here. */
    fun knowing(own: NoteText): NoteText {
        val files = own.pictures.map { it.picture }.filter { it.file != null }
        return if (files.isEmpty()) this else copy(pictures = pictures.map { at -> files.find(at.picture::isSame)?.let { at.copy(picture = at.picture.copy(file = it.file)) } ?: at })
    }

    fun pictureAt(at: Int): NotePicture? = pictures.find { it.at == at }?.picture

    fun isSame(other: NoteText): Boolean = text == other.text && pictures.size == other.pictures.size &&
        pictures.indices.all { pictures[it].at == other.pictures[it].at && pictures[it].picture.isSame(other.pictures[it].picture) }
}

/**
 * The one way a note changes: the signs from `from` up to `to` give way to `insert`. Everything else stays, byte for byte.
 * `pictures`: which signs of `insert` are pictures, counted from its start.
 */
@Serializable
data class Change(val from: Int, val to: Int, val insert: String, val pictures: List<Placed> = emptyList()) {
    init { require(from in 0..to) { "from $from to $to" } }
    constructor(from: Int, to: Int, words: NoteText) : this(from, to, words.text, words.pictures)

    /** By how much the text grows. */
    val more: Int get() = insert.length - (to - from)
    val words: NoteText get() = NoteText(insert, pictures)

    fun on(text: String): String = buildString(text.length + more) { append(text, 0, from).append(insert).append(text, to, text.length) }

    /**
     * Where a place of the text is after it. Of what goes it stays at the edge. What goes in at the very place stands behind it; only whole lines push it
     * down. `text`: before it or after it, for up to `from` both are the same.
     */
    fun moved(place: Int, text: String): Int = if (place > to || place == to && (to > from || insert.endsWith('\n') && (from == 0 || text[from - 1] == '\n'))) place + more else minOf(place, from + insert.length)

    /** What takes it back, once it was done to `text`. */
    fun opposite(text: NoteText) = Change(from, from + insert.length, text.part(from, to))
}

/** The smallest change that makes `new` of `old`, by what both begin and end with. Null: they are the same. Never cuts a sign of two units (an emoji) in the middle. */
fun changeBetween(old: String, new: String): Change? = changeBetween(NoteText(old), NoteText(new))

/** `at`: where `old` begins in its note. */
fun changeBetween(old: NoteText, new: NoteText, at: Int = 0): Change? {
    if (old.isSame(new)) return null
    val (a, b) = old.text to new.text
    val hasPictures = old.pictures.isNotEmpty() || new.pictures.isNotEmpty()
    fun same(i: Int, j: Int): Boolean {
        if (a[i] != b[j] || a[i] != PICTURE || !hasPictures) return a[i] == b[j]
        val (one, other) = old.pictureAt(i) to new.pictureAt(j)
        return if (one == null || other == null) one == other else one.isSame(other)
    }
    val shorter = minOf(a.length, b.length)
    var start = 0
    while (start < shorter && same(start, start)) start++
    if (start > 0 && a[start - 1].isHighSurrogate()) start--
    var end = 0
    while (end < shorter - start && same(a.length - 1 - end, b.length - 1 - end)) end++
    if (end > 0 && a[a.length - end].isLowSurrogate()) end--
    return Change(at + start, at + a.length - end, new.part(start, b.length - end))
}

/**
 * These changes, which all count from `base`, and then `next`, which counts from the text they make: again as changes that count from `base`, in order and
 * apart from each other. Where they give the words of `base` back, nothing is left of them.
 */
fun List<Change>.then(next: Change, base: NoteText): List<Change> {
    val before = mutableListOf<Change>()
    val met = mutableListOf<Change>()
    val after = mutableListOf<Change>()
    // How much further things stand in the text than in the base: in front of the first change that is met, and behind the last.
    var ahead = 0
    var behind = 0
    var first = 0
    var last = 0
    var moved = 0
    for (one in this) {
        val start = one.from + moved
        val end = start + one.insert.length
        moved += one.more
        when {
            end < next.from -> { before += one; ahead = moved; behind = moved }
            start > next.to -> after += one
            else -> { if (met.isEmpty()) first = start; met += one; last = end; behind = moved }
        }
    }
    val isIn = met.isNotEmpty() && first <= next.from
    val isOut = met.isNotEmpty() && last >= next.to
    val words = (if (isIn) met.first().words.part(0, next.from - first) else NoteText()) + next.words +
        if (isOut) met.last().words.let { it.part(it.text.length - (last - next.to), it.text.length) } else NoteText()
    val from = if (isIn) met.first().from else next.from - ahead
    val to = if (isOut) met.last().to else next.to - behind
    return before + listOfNotNull(changeBetween(base.part(from, to), words, from)) + after
}

/** The part `from` to `to` of a note as a field shows it: every CR is left out, and stays in the note. */
class Shown(private val note: String, private val from: Int, to: Int) {
    /** Where each shown sign stands in the note; null when none is left out. */
    private val places: IntArray? = if ((from until to).none { note[it] == '\r' }) null else (from until to).filter { note[it] != '\r' }.toIntArray()
    val text: String = if (places == null) note.substring(from, to) else String(CharArray(places.size) { note[places[it]] })

    /** The place in the note right behind the shown sign before `at`, so in front of the CR of a line's end. */
    fun inNote(at: Int): Int = when {
        places == null -> from + at
        at == 0 -> from
        else -> places[at - 1] + 1
    }

    fun inField(place: Int): Int = if (places == null) (place - from).coerceIn(0, text.length) else places.count { it < place }

    /** What changes in the note when the field says `now`. New lines end as the line beside them does. */
    fun changeTo(now: String): Change? {
        val change = changeBetween(text, now.replace("\r", "")) ?: return null
        val start = inNote(change.from)
        return Change(start, inNote(change.to), if ('\n' in change.insert) change.insert.replace("\n", endingAt(note, start)) else change.insert)
    }
}

/** How the line at `place` ends; the last line takes the end of the one before it. */
fun endingAt(note: String, place: Int): String {
    val end = note.indexOf('\n', place).takeIf { it >= 0 } ?: note.lastIndexOf('\n')
    return if (end > 0 && note[end - 1] == '\r') "\r\n" else "\n"
}
