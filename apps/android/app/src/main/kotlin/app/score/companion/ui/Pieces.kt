package app.score.companion.ui

import app.score.companion.core.api.ApprovalPart
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.Message
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.UnknownPart
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.words.Block
import app.score.companion.core.words.Budget
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.Draws
import app.score.companion.core.words.LONGEST_TEXT
import app.score.companion.core.words.Named
import app.score.companion.core.words.blocksOf
import app.score.companion.core.words.rowsOf
import java.util.IdentityHashMap

/** A part of a message that the list draws by itself, so that a long message costs no more than what is seen of it. */
sealed interface Piece {
    /** `fromOthers` stands at each piece: whoever scrolls into the middle has to see it too. */
    class Words(val blocks: List<Block>, val fromOthers: Boolean) : Piece
    /** As it was typed. */
    class Plain(val text: String, val fromOthers: Boolean) : Piece
    class Steps(val part: StepsPart) : Piece
    /** A page, a drawing or a diagram of its own words, and what it names as a picture. */
    class Drawing(val drawn: Drawn, val isReady: Boolean) : Piece
    class Picture(val named: Named) : Piece
    /** Beside each other: two, or one. `isAlone`: the message has no other. */
    class Pictures(val files: List<FilePart>, val isAlone: Boolean) : Piece
    class Document(val file: FilePart) : Piece
    class Approval(val id: String) : Piece
    class Note(val words: String) : Piece
    /** Somebody who isn't in the room, and the way to add them. */
    class Outside(val words: String, val agentId: String) : Piece
    /** The bubble of the person: small, and drawn as one. */
    class Own(val pieces: List<Piece>) : Piece
    data object Writing : Piece
}

private const val GOES_ON = "This goes on. Open Score to read the rest."
/** Pictures and files under the person's own words. */
private const val MOST_OWN = 40

/** `showsPictures`: false where only the names of the files are wanted. */
fun piecesOf(message: Message, showsPictures: Boolean = true): List<Piece> {
    val isOwn = message.agentId == null
    val budget = if (isOwn) Budget(blocks = MOST_OWN) else Budget()
    val all = mutableListOf<Piece>()
    // Words and steps in their order, everything else behind them.
    for (part in message.parts) when (part) {
        is TextPart -> if (part.text.isNotBlank()) {
            if (isOwn) { if (budget.block()) all += Piece.Plain(textOf(budget.text(part.text), LONGEST_TEXT), part.fromOthers) }
            else {
                // What somebody outside wrote is shown as they wrote it.
                val draws = if (part.fromOthers) Draws.NOTHING else if (message.writing) Draws.LATER else Draws.NOW
                val named = if (draws == Draws.NOW) part.drawn.map { Named(it.n, it.from, it.to, lineOf(it.words, 200), it.kind, it.why?.let { why -> lineOf(why, 300) }) } else emptyList()
                rowsOf(blocksOf(part.text, budget, draws, named)).mapTo(all) { row ->
                    when (val one = row.first()) {
                        is Block.Drawing -> Piece.Drawing(one.drawn, one.isReady)
                        is Block.Picture -> Piece.Picture(one.named)
                        else -> Piece.Words(row, part.fromOthers)
                    }
                }
            }
        }
        is StepsPart -> if (!isOwn && budget.block()) all += Piece.Steps(part)
        else -> Unit
    }
    val (pictures, files) = message.parts.filterIsInstance<FilePart>().partition { it.image && showsPictures }
    for (row in pictures.chunked(2)) if (budget.block()) all += Piece.Pictures(row, pictures.size == 1)
    for (file in files) if (budget.block()) all += Piece.Document(file)
    for (part in message.parts) when (part) {
        is ApprovalPart -> if (budget.block()) all += Piece.Approval(part.id)
        is OtherPart -> if (budget.block()) all += textOf(part.text, 600).let { words -> part.add?.takeIf { it.isOpen }?.let { Piece.Outside(words, it.agentId) } ?: Piece.Note(words) }
        is UnknownPart -> if (budget.block()) all += Piece.Note("Open Score for this")
        else -> Unit
    }
    if (budget.isCut) all += Piece.Note(GOES_ON)
    if (isOwn) return listOf(Piece.Own(all))
    if (message.writing) all += Piece.Writing
    return all
}

/** One line of the list. */
class PieceRow(val message: Message, val piece: Piece, n: Int) {
    val isFirst = n == 0
    /** What is written now stays the last, however many come before it. */
    val key = if (piece == Piece.Writing) "${message.id} writing" else "${message.id} $n"
}

/** The rows of these messages, the oldest first. Only a message that changed is read again. */
class PieceRows {
    private var known = IdentityHashMap<Message, List<PieceRow>>()

    fun of(messages: List<Message>): List<PieceRow> {
        val now = IdentityHashMap<Message, List<PieceRow>>()
        val all = messages.flatMap { one -> (known[one] ?: piecesOf(one).mapIndexed { n, piece -> PieceRow(one, piece, n) }).also { now[one] = it } }
        known = now
        return all
    }
}
