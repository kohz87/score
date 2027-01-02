package app.score.companion.ui

import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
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
import app.score.companion.files.FOR_NOTE
import app.score.companion.files.Pickers
import app.score.companion.files.taken
import app.score.companion.model.AppModel
import app.score.companion.model.ChatKey
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.Shown
import app.score.companion.model.Stage
import app.score.companion.model.WrittenNote
import app.score.companion.share.pasted
import java.time.LocalDateTime
import java.time.ZoneId

@Composable
fun ScoreScreen(model: AppModel, pickers: Pickers, onUnlock: () -> Unit) {
    val context = LocalContext.current
    val stage by model.stage.collectAsState()
    val inside by model.inside.collectAsState()
    val presses = object : Presses {
        override fun scanned(text: String) = model.scanned(text)
        override fun cancelLinking() = model.cancelLinking()
        override fun unlock() = onUnlock()
        override fun again() = model.again()
        override fun linkAgain() = model.linkAgain()
        override fun change(what: (PhoneSettings) -> PhoneSettings) = model.change(what)
        override fun lockAfter(minutes: Int) = model.lockAfter(minutes)
        override fun unlink() = model.unlink()
        override fun tellBy(way: Way) = model.tellBy(way)
        override fun lookAtRights() = model.lookAtRights()
        override fun saw(approvalId: String, now: Glimpse) = model.deciding?.saw(approvalId, now) ?: Unit
        override fun tick(approvalId: String, n: Int, on: Boolean) = model.deciding?.tick(approvalId, n, on) ?: Unit
        override fun approve(approvalId: String, forJob: Boolean) = model.deciding?.approve(approvalId, forJob) ?: Unit
        override fun refuse(approvalId: String) = model.deciding?.refuse(approvalId) ?: Unit
        override fun arrived() = model.arrived()
        override fun look(id: String) = model.arriving.look(id)
        override fun sawNew() = model.arriving.seen()
        override fun say(sentence: String) = model.say(sentence)
        override fun show(what: Shown) = model.show(what)
        override fun draft(key: ChatKey) = model.writing.boxes.draft(key)
        override fun send(key: ChatKey, isHome: Boolean) = model.send(key, isHome)
        override fun takeBack(letter: Letter) = model.writing.takeBack(letter)
        override fun sendAgain(letter: Letter) = model.writing.again(letter)
        override fun remove(key: ChatKey, file: Enclosed) = model.writing.boxes.remove(key, file)
        override fun pickPhotos(key: ChatKey) = pickers.photos(key)
        override fun pickFiles(key: ChatKey) = pickers.files(key)
        override fun took(key: ChatKey, picture: Bitmap) = model.writing.boxes.add(key, listOf(taken(picture)))
        override fun older(key: ChatKey) = model.talking?.older(key) ?: Unit
        override fun seen(chatId: String, messageId: String) = model.talking?.seen(chatId, messageId) ?: Unit
        override fun stop(chatId: String, messageId: String) = model.talking?.stop(chatId, messageId) ?: Unit
        override fun add(chatId: String, messageId: String, agentId: String) = model.talking?.add(chatId, messageId, agentId) ?: Unit
        override fun answer(question: Question, chosen: List<String>) = model.talking?.answer(question, chosen) ?: Unit
        override fun reply(questionId: String) = model.writing.boxes.reply(questionId)
        override fun hold(file: FileAt) = model.files.hold(file)
        override fun release(file: FileAt) = model.files.release(file)
        override fun shot(file: FileAt) = model.files.shot(file)
        override fun load(file: FileAt) = model.files.load(file)
        override fun save(file: FileAt) = pickers.save(file)
        override val drawings get() = model.drawings
        override fun paper(file: FileAt) = model.files.paper?.takeIf { it.file == file }
        override fun read(file: FileAt) = model.files.read(file)
        override fun act(task: TaskDetail, action: String, text: String?) = model.acting?.press(task, action, text) ?: Unit
        override fun edit(task: TaskDetail, change: TaskChange) = model.acting?.edit(task, change) ?: Unit
        override fun opened(task: TaskDetail) = model.acting?.opened(task) ?: Unit
        override fun sawStart(taskId: String, now: Glimpse) = model.acting?.saw(taskId, now) ?: Unit
        override fun start(taskId: String, now: Boolean) = model.acting?.start(taskId, now) ?: Unit
        override val newTask get() = model.writing.tasks.box
        override fun create() = model.create()
        override fun yes(task: NewTask, begins: When?) = model.writing.tasks.again(task, begins)
        override fun takeBack(task: NewTask) = model.writing.tasks.takeBack(task, ZoneId.systemDefault())
        override val share get() = model.writing.sharing.box
        override fun sendShare(share: Share, to: ShareTo, name: String) = model.writing.sharing.send(share, to, name)
        override fun shareToTask(share: Share, then: () -> Unit) = model.writing.sharing.toTask(share, then)
        override fun shareToNote(share: Share, then: (String) -> Unit) = model.notes.take(share, model.writing.sharing.box.words.text.toString(), then)
        override fun dropShare(share: Share) = model.writing.sharing.drop(share)
        override fun closeShare() = model.writing.sharing.close()
        override fun toldOfApp(build: Int) = model.toldOfApp(build)
        override fun getApp(newest: Newest) = model.updating.get(newest)
        override fun saveApp(newest: Newest) = pickers.save(newest)
        override fun pauseAll() = model.settling?.pauseAll() ?: Unit
        override fun pause(agentId: String) = model.settling?.pause(agentId) ?: Unit
        override fun resumeAll() = model.settling?.resumeAll() ?: Unit
        override fun resume(agentId: String) = model.settling?.resume(agentId) ?: Unit
        override fun model(agentId: String, to: AgentModels.Item) = model.settling?.model(agentId, to) ?: Unit
        override fun watched(agentId: String) = model.watching.of(agentId)
        override fun watch(who: Any, agentId: String, spot: Spot, isSeen: Boolean) = model.watching.watch(who, agentId, spot, isSeen)
        override fun unwatch(who: Any) = model.watching.unwatch(who)
        override fun goOn() = model.watching.touched()
        override fun stopScreen(agentId: String, run: String) = model.watching.stop(agentId, run)
        override val notes get() = model.notes
        override fun notePhotos(one: WrittenNote) = pickers.notePhotos(one.draft.id)
        override fun noteTook(one: WrittenNote, picture: Bitmap) = model.notes.put(one, listOf(taken(picture, FOR_NOTE)))
        override fun notePicture(one: WrittenNote, uri: Uri, held: Any) = model.notes.put(one, listOf(context.pasted(uri, held)))
        override fun browse(address: String) {
            if (!context.browse(address)) model.say("This phone has no browser for it.")
        }
    }
    ScoreLook { Everything(stage, inside, presses) }
}

@Composable
fun Everything(stage: Stage, inside: Inside, presses: Presses, now: LocalDateTime = LocalDateTime.now()) {
    // Above the lock, so that the person is where they were after it. Another link begins at Home.
    val nav = rememberSaveable(saver = Nav.saver) { Nav() }
    if (stage is Stage.Linking || stage == Stage.Removed) LaunchedEffect(Unit) { nav.reset() }
    Box(Modifier.fillMaxSize().background(colors.ground)) {
        when (stage) {
            Stage.Opening -> Unit
            is Stage.Linking -> LinkScreen(stage.step, presses)
            Stage.CantRead -> CantRead(inside, presses)
            Stage.Locked -> LockScreen(presses::unlock)
            Stage.Inside -> Places(inside, presses, now, nav)
            Stage.Removed -> Middle {
                Logo(52.dp)
                MiddleTitle("This phone was removed")
                MiddleText("Somebody removed it in Score. It keeps nothing of Score any more.")
                Button("Link it again", presses::linkAgain, Modifier.padding(top = 14.dp), ButtonLook.INK)
            }
            is Stage.TooOld -> Middle {
                Logo(52.dp)
                MiddleTitle("This app is too old")
                MiddleText(stage.message)
                inside.newest?.let { NewerApp(it, inside.getting, presses, Modifier.padding(top = 14.dp)) }
                Button("Try again", presses::again, Modifier.padding(top = 14.dp))
            }
        }
    }
}

@Composable
private fun CantRead(inside: Inside, presses: Presses) {
    var isAsking by remember { mutableStateOf(false) }
    BackHandler(isAsking) { isAsking = false }
    UnderSheet(isAsking) {
        Middle {
            Logo(52.dp)
            MiddleTitle("This phone can’t read its link")
            MiddleText("Its own safe place for keys doesn’t answer now. Nothing was deleted, and Score tries again by itself. Starting the phone anew may help.")
            Button("Try again", presses::again, Modifier.padding(top = 14.dp), ButtonLook.INK)
            Button("Link again", { isAsking = true })
        }
    }
    if (isAsking) LinkAgainSheet(presses, inside) { isAsking = false }
}

@Composable
private fun LockScreen(onUnlock: () -> Unit) = Middle {
    Logo(56.dp)
    MiddleTitle("Score")
    MiddleText("Linked to your server at home")
    FingerButton(onUnlock, Modifier.padding(top = 96.dp))
    MiddleText("Touch to unlock", Modifier.padding(top = 12.dp))
}

/** `.tst` */
@Composable
fun Notice(sentence: String, modifier: Modifier = Modifier) = Text(
    sentence,
    modifier.fillMaxWidth().padding(16.dp).background(colors.ink, RoundedCornerShape(16.dp)).padding(horizontal = 16.dp, vertical = 12.dp)
        .semantics { liveRegion = LiveRegionMode.Polite },
    color = colors.ground, style = Type.body.copy(fontWeight = FontWeight.Medium),
)
