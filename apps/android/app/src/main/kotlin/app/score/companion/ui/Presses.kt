package app.score.companion.ui

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.text.input.TextFieldState
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.Newest
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.api.Question
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.keep.Way
import app.score.companion.core.screen.Spot
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskChange
import app.score.companion.core.task.When
import app.score.companion.model.ChatKey
import app.score.companion.model.Draft
import app.score.companion.model.Drawings
import app.score.companion.model.FileAt
import app.score.companion.model.Notes
import app.score.companion.model.Paper
import app.score.companion.model.ShareBox
import app.score.companion.model.Shot
import app.score.companion.model.Shown
import app.score.companion.model.TaskBox
import app.score.companion.model.Watched
import app.score.companion.model.WrittenNote

/** What a press on the screen can do. The screens know the model by this alone. */
interface Presses : ChatPresses, TaskPresses, SharePresses, AppPresses, AgentPresses, ScreenPresses, NotePresses {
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
    fun approve(approvalId: String, forJob: Boolean = false)
    fun refuse(approvalId: String)

    /** What a notification was about stands there now, or it is over. */
    fun arrived()

    /** From the banner to its card in the bell; and: what the banner says was seen, or put away. */
    fun look(id: String)
    fun sawNew()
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

    /** The box for an answer in the person's own words. */
    fun reply(questionId: String): TextFieldState

    fun shot(file: FileAt): Shot?

    /** It is on the screen, and then no more. */
    fun hold(file: FileAt)
    fun release(file: FileAt)
    fun load(file: FileAt)
    fun save(file: FileAt)

    /** The pages, drawings and diagrams on the screen. */
    val drawings: Drawings

    /** As text. Null: it wasn't asked for. */
    fun paper(file: FileAt): Paper?
    fun read(file: FileAt)

    /** Leaves the app, after the person has read where to. */
    fun browse(address: String)
}

/** On the board, and on the pages of a task. `task`: as it stood on the screen when it was pressed. */
interface TaskPresses {
    fun act(task: TaskDetail, action: String, text: String? = null)
    fun edit(task: TaskDetail, change: TaskChange)

    /** The result stands on the screen. */
    fun opened(task: TaskDetail)

    /** What the screen shows of a piece of the card of its Start now. */
    fun sawStart(taskId: String, now: Glimpse)

    /** With the finger. `now`: without the time or the tasks it waits for. */
    fun start(taskId: String, now: Boolean)

    /** The page "New task". */
    val newTask: TaskBox
    fun create()

    /** One that this phone still keeps: the person's new yes, or back on the page. */
    fun yes(task: NewTask, begins: When?)
    fun takeBack(task: NewTask)
}

/** On the sheet "Share to Score". `share`: what stood on the screen when it was pressed. */
interface SharePresses {
    val share: ShareBox
    fun sendShare(share: Share, to: ShareTo, name: String)

    /** `then`: once it stands on the page "New task". */
    fun shareToTask(share: Share, then: () -> Unit)

    /** A note of its own, in the Inbox. `then`: with its name, once it is kept as one. */
    fun shareToNote(share: Share, then: (String) -> Unit)
    fun dropShare(share: Share)
    fun closeShare()
}

/** Under You › Agents. The last two and the model need the finger. */
interface AgentPresses {
    fun pauseAll()
    fun pause(agentId: String)
    fun resumeAll()
    fun resume(agentId: String)
    fun model(agentId: String, to: AgentModels.Item)
}

/** Of the agents' screens: looking, and Stop. Nothing here reaches into one. */
interface ScreenPresses {
    fun watched(agentId: String): Watched

    /** `who`: one place on the phone that shows it. `isSeen`: it lies open before the person. */
    fun watch(who: Any, agentId: String, spot: Spot, isSeen: Boolean)
    fun unwatch(who: Any)
    fun goOn()

    /** Ends this one work. */
    fun stopScreen(agentId: String, run: String)
}

/** Under You › Knowledge, and "What it remembers" of an agent. */
interface NotePresses {
    /** What stands on those pages, and what is written on them. */
    val notes: Notes

    /** Android's own picker, for pictures inside this note. */
    fun notePhotos(one: WrittenNote)
    fun noteTook(one: WrittenNote, picture: Bitmap)

    /** One that came by the keyboard or the clipboard. `held`: as long as that lives, Android lets this app read the address. */
    fun notePicture(one: WrittenNote, uri: Uri, held: Any)
}

/** A newer app: from Score, then to where the person says. */
interface AppPresses {
    fun toldOfApp(build: Int)
    fun getApp(newest: Newest)
    fun saveApp(newest: Newest)
}
