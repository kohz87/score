package app.score.companion.ui

import android.graphics.Bitmap
import androidx.compose.foundation.text.input.TextFieldState
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.api.Question
import app.score.companion.core.keep.Way
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.model.ChatKey
import app.score.companion.model.Draft
import app.score.companion.model.FileAt
import app.score.companion.model.Shot
import app.score.companion.model.Shown

/** What a press on the screen can do. The screens know the model by this alone. */
interface Presses : ChatPresses {
    fun scanned(text: String): Boolean
    fun cancelLinking()
    fun unlock()
    fun again()
    fun linkAgain()
    fun change(what: (PhoneSettings) -> PhoneSettings)
    fun lockAfter(minutes: Int)
    fun unlink()
    fun tellBy(way: Way)

    /** They come back from a question or a page of Android. */
    fun lookAtRights()

    /** What the screen shows of a piece of an approval now. */
    fun saw(approvalId: String, now: Glimpse)
    fun tick(approvalId: String, n: Int, on: Boolean)
    fun approve(approvalId: String)
    fun refuse(approvalId: String)

    /** What a notification was about stands there now, or it is over. */
    fun arrived()
    fun say(sentence: String)

    /** What stands on the screen now, so that this is kept up to date. */
    fun show(what: Shown)
}

/** In a chat, and on Home, which is one. */
interface ChatPresses {
    fun draft(key: ChatKey): Draft
    fun send(key: ChatKey, isHome: Boolean)
    fun takeBack(letter: Letter)
    fun sendAgain(letter: Letter)
    fun remove(key: ChatKey, file: Enclosed)

    /** Android's own pickers: they give what was picked, and nothing else of the phone. */
    fun pickPhotos(key: ChatKey)
    fun pickFiles(key: ChatKey)
    fun took(key: ChatKey, picture: Bitmap)

    fun older(key: ChatKey)
    fun seen(chatId: String, messageId: String)
    fun stop(chatId: String, messageId: String)
    fun add(chatId: String, messageId: String, agentId: String)
    fun answer(question: Question, chosen: List<String>)

    /** What came of a task; null: its sheet is closed. */
    fun outcome(taskId: String?)

    /** The box for an answer in the person's own words. */
    fun reply(questionId: String): TextFieldState

    fun shot(file: FileAt): Shot?

    /** It is on the screen, and then no more. */
    fun hold(file: FileAt)
    fun release(file: FileAt)
    fun load(file: FileAt)
    fun save(file: FileAt)

    /** Leaves the app, after the person has read where to. */
    fun browse(address: String)
}
