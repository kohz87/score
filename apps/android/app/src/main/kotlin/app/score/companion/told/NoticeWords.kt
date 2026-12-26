package app.score.companion.told

import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.Ring

/** With "Hide details", and whenever nobody may know more, this is all that a notification says. */
const val SOMETHING_WAITS = "Something waits in Score"

/** What can be pressed on it, besides the notification itself, which opens Score. */
sealed interface Press {
    val label: String

    /** A yes is never given here: it opens the card. */
    data object Look : Press { override val label = "Look and approve" }
    data object Refuse : Press { override val label = "Refuse" }
    data class Answer(override val label: String) : Press
}

data class NoticeWords(val title: String, val text: String?, val presses: List<Press>)

/** The most that a notification has room for. */
private const val MOST_ANSWERS = 3

/**
 * `isOpen`: the phone is unlocked, and will be told when it locks. Only then the words of others and the buttons stand there. On a locked
 * phone it says who wants what of the person, and with "Hide details" not even that.
 */
fun wordsOf(ring: Ring, isOpen: Boolean): NoticeWords {
    val notice = ring.notice
    // Without a text the person hides details: Score sends none then.
    val text = notice?.text ?: return NoticeWords(SOMETHING_WAITS, null, emptyList())
    val title = lineOf(notice.title, 120).ifEmpty { SOMETHING_WAITS }
    if (!isOpen) return NoticeWords(title, null, emptyList())
    val presses = when {
        ring.kind != Ledger.WAITS -> emptyList()
        ring.about.what == "approval" -> listOf(Press.Refuse, Press.Look)
        ring.about.what == "question" -> notice.answers.filter { lineOf(it) == it && it.isNotEmpty() }.take(MOST_ANSWERS).map(Press::Answer)
        else -> emptyList()
    }
    return NoticeWords(title, textOf(text, 400).ifEmpty { null }, presses)
}
