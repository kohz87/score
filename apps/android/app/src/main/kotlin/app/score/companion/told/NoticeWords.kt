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
    /** It leads into Score, where the card stands whole. */
    val opens: Boolean get() = false

    /** A yes is never given here: it opens the card. */
    data object Look : Press { override val label = "Look and approve"; override val opens = true }
    /** Not all of it stands there, so nothing is answered from there either. */
    data object ReadAll : Press { override val label = "Open to read it all"; override val opens = true }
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
    val shown = textOf(text, 400)
    val answers = notice.answers.filter { lineOf(it) == it && it.isNotEmpty() }.take(MOST_ANSWERS)
    // Score cut it, or this phone would: also an answer that has no room, or that can't be shown as it is.
    val isWhole = !notice.cut && shown == text && title == notice.title && answers == notice.answers
    val presses = when {
        ring.kind != Ledger.WAITS || ring.about.what != "approval" && ring.about.what != "question" -> emptyList()
        !isWhole -> listOf(Press.ReadAll)
        ring.about.what == "approval" -> listOf(Press.Refuse, Press.Look)
        else -> answers.map(Press::Answer)
    }
    return NoticeWords(title, shown.ifEmpty { null }, presses)
}
