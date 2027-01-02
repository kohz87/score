package app.score.companion

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.mutableStateMapOf
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.digestOf
import app.score.companion.core.answer.startDigestOf
import app.score.companion.core.api.Agent
import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.Chat
import app.score.companion.core.api.Cost
import app.score.companion.core.api.Device
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.GaveOut
import app.score.companion.core.api.Happened
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.Move
import app.score.companion.core.api.Need
import app.score.companion.core.api.Newest
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.api.Question
import app.score.companion.core.api.Start
import app.score.companion.core.api.StartCard
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.Task
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.TextPart
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Place
import app.score.companion.core.screen.Spot
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.talk.Talk
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskChange
import app.score.companion.core.task.When
import app.score.companion.model.At
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Draft
import app.score.companion.model.Drawings
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.model.Paper
import app.score.companion.model.ShareBox
import app.score.companion.model.Shot
import app.score.companion.model.Shown
import app.score.companion.model.TaskBox
import app.score.companion.model.Watched
import app.score.companion.model.WrittenNote
import app.score.companion.ui.Presses
import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDateTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers

/** The made-up world of the mock-up, as Score would tell it. */
object MadeUp {
    val now: LocalDateTime = LocalDateTime.of(2026, 12, 25, 19, 42)
    private const val AT = "2026-12-25T18:40:00Z"
    private fun agent(id: String, role: String, color: String, shape: String, state: String = "idle") = Agent(id, id, role, color, shape, state, null)
    private fun chat(id: String, name: String, agentId: String? = null, members: List<String> = emptyList(), working: List<String> = emptyList(), last: Chat.Last? = null) =
        Chat(id, if (agentId == null) "room" else "agent", name, agentId, members, 0, working, false, last)
    fun task(title: String, column: String, agentId: String?, note: String?, start: Start? = null, need: Need? = null, said: String? = null, gaveOut: List<GaveOut> = emptyList()) =
        Task(title, "T-1", title, column, agentId, null, note, AT, start, need, said, gaveOut)
    private fun need(kind: String, words: String, why: String, choices: List<String>, vararg buttons: String) = Need(kind, words, why, choices, buttons.map { Need.Button(it, it) })
    /** Its four ways on, as the web has them. */
    val partly = need("partly", "Partly done", "Only a part of it is done.", emptyList(), "Try again", "Ask for a change", "Give to another agent", "Leave it")
    /** Of a Score that is newer than this app. */
    val odd = need("weather", "Waits for sun", "It rains.", listOf("Wait", "Take a coat"), "Dance")
    val gaveOut = task("Plan the move", "doing", "lead", "Waits for work it gave out", gaveOut = listOf(GaveOut("T-7", asks = true)))
    val half = task("Move the notes", "needs_you", "builder", "Partly done", need = partly, said = "Two of three folders are moved.")

    val main = ChatKey("c-lead", "t")
    val room = ChatKey("r1")
    private fun talk(before: String?, vararg all: Message) = Talk().newest(Messages(all.reversed(), before, 5))
    private val words = arrayOf(
        Message("1", null, AT, false, listOf(TextPart("Why did search get slow last week?"))),
        Message(
            "2", "lead", AT, false,
            listOf(StepsPart(5, listOf("read_file", "search_files", "terminal")), TextPart("The index was rebuilt on every save. **builder** fixed it and **reviewer** checked it. Search answers in 40 ms again.")),
        ),
    )
    private const val TABLE = "Here is how it stands:\n\n| Part | Who | State | What is left |\n|---|---|---|---|\n| Search | builder | done | nothing |\n| Notes | builder | half | the last part, and a look at the words |\n\n" +
        "- The tests are green\n- [The notes](https://example.org/notes) are a draft\n\n```\npnpm release --tag 2.4 --dry-run --with-a-long-line-that-moves\n```"
    private val said = arrayOf(
        Message("11", null, AT, false, listOf(TextPart("@builder how far is the release?"), FilePart(1, "board.png", true, 90_000))),
        Message("12", "builder", AT, false, listOf(StepsPart(1, listOf("terminal")), TextPart(TABLE), FilePart(1, "start.png", true, 90_000), FilePart(2, "phone.png", true, 90_000), FilePart(3, "notes.pdf", false, 412_000))),
        Message("13", "reviewer", AT, true, listOf(TextPart("I look at the notes now."))),
    )
    val letter = Letter("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a78", "r1", "Then send it to me when it is ready.", 1_798_224_000_000)

    /** With the digest that Score would send. */
    fun signed(card: Approval, onlyInScore: String? = null) = card.run { Approval(id, agentId, agentName, title, command, lines, chatId, list, at, until, digestOf(this), onlyInScore) }
    val push = signed(Approval("a", "builder", "builder", "Push the release branch?", "git push origin release", listOf("Asked in Release 2.4", "It sends something to another computer."), "r1", at = AT, until = "2026-12-25T19:10:00Z"))

    /** One that can be allowed for the rest of the job too. */
    val check = with(Approval("j", "builder", "builder", "Run a command", "npm run check -- --changed", listOf("Asked in Release 2.4", "In the folder /work/release-notes", "It may use the network"), "r1", at = AT, until = "2026-12-26T06:40:00Z"), "Exactly this command, in this folder, until the job ends, 12 hours at most")
    fun with(card: Approval, forJob: String) = signed(card).run { Approval(id, agentId, agentName, title, command, lines, chatId, list, at, until, digest, null, forJob) }

    val settings = PhoneSettings(waits = true, done = true, messages = false, hideDetails = true, quiet = PhoneSettings.Quiet(true, "22:00", "07:00", "UTC"))
    val inside = Inside(
        connection = Connection.Here(Place.HOME),
        readAt = Instant.parse("2026-12-25T19:42:00Z"),
        home = Home(Home.Main("lead", "c-lead", "t"), waiting = 2, working = 1, results = listOf(Home.Result("t1", "What made search slow", "lead", "2026-12-25T18:41:00Z"))),
        talks = mapOf(main to talk(null, *words), room to talk("m0", *said), ChatKey("c-builder") to talk(null)),
        agents = listOf(
            agent("lead", "Leads the team", "#7c6cf2", "ball"),
            agent("builder", "Builds features", "#2fbf8f", "square", "working"),
            agent("reviewer", "Checks work before it ships", "#e0a526", "flower"),
            agent("designer", "Screens, boards and images", "#ec5f7e", "blob"),
        ).associateBy { it.id },
        chats = listOf(
            chat("r2", "Start page", members = listOf("lead", "designer"), working = listOf("designer")),
            chat("r1", "Release 2.4", members = listOf("lead", "builder", "reviewer")),
            chat("r3", "Hosting", members = listOf("lead", "builder"), last = Chat.Last("2026-12-24T09:12:00Z", "builder", "The third plan is the cheapest one for us.")),
            chat("c-lead", "lead", "lead"), chat("c-builder", "builder", "builder", last = Chat.Last("2026-12-25T17:05:00Z", "builder", "Done.")),
            chat("c-reviewer", "reviewer", "reviewer"), chat("c-designer", "designer", "designer"),
        ),
        tasks = listOf(
            task("Dark mode on phones", "todo", "builder", null, Start(true, "2026-12-26T09:00:00Z")),
            task("Compare three hosting plans", "todo", "lead", "Starts after T-3", Start(true, "2027-01-04T09:00:00Z", after = listOf(Start.Before("T-3")))),
            task("Write the release notes", "doing", "builder", null),
            task("Pick a photo for the start page", "needs_you", "designer", "Asks you"),
            task("Send the weekly numbers", "needs_you", "lead", "Blocked", Start(true, late = "2026-12-24T09:00:00Z")),
            task("Slow search", "done", "reviewer", null),
        ),
        waiting = listOf(
            push,
            Question("q", "designer", "Which photo do you like?", "r2", listOf("The mountain", "The harbour", "Neither, look for others")),
        ),
        way = Way.AT_ONCE,
        device = Device("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77", "My phone", AT, true, settings),
    )
    private fun mail(n: Int, what: String, who: String, open: Boolean = true) =
        Calls.Call(n, open, listOf(Calls.Name(what, who, "2026-12-2$n")), shown = "{\"threadId\":\"$n\"}", said = "Gmail wants to move this conversation to the trash:\n\n\"$what\" from $who")
    /** A question of a connector's server about several mails, as Score sends it. */
    val mails = signed(Approval(
        "l", "lead", "lead", "Move 3 conversations to the trash", "", listOf("Asked in Release 2.4"), "r1",
        Calls(
            "server", "Gmail", "trash_thread",
            listOf(mail(1, "Winter sale: 40% off lamps", "Lamp Shop <news@lamps.example>"), mail(2, "Your weekly digest", "Forum <digest@forum.example>"), mail(3, "Garden newsletter", "Garden Club <post@garden.example>", open = false)),
            Calls.Yes("Your choice", "Allow once", "approval_choice: ALLOW_ONCE"),
        ),
        AT,
    ))
    /** The person named somebody who isn't there. */
    val outsider = Message("21", null, AT, false, listOf(TextPart("@designer does this look right?"), OtherPart("designer isn’t in this room.", OtherPart.Add("designer", "open"))))
    fun waits(need: Need, said: String, taskId: String? = null) = OtherWaiting("needs:${need.kind}", "A task of builder waits for you.", null, OtherWaiting.About("Move the notes", said, need), taskId = taskId)
    val outcome = Outcome.There("t1", TaskDetail("t1", "What made search slow", "lead", "c-lead", "2026-12-25T18:41:00Z", said[1]))

    private val byPerson = listOf(Happened("2026-12-25T17:00:00Z", null, "You made it."), Happened("2026-12-25T17:01:00Z", "builder", "builder began."))
    private fun moves(vararg all: Pair<String, String?>) = all.map { (action, asks) -> Move(action, LABELS.getValue(action), asks) }
    private val LABELS = mapOf(
        "start" to "Start", "start_now" to "Start now", "stop" to "Stop", "complete" to "Mark done", "answer" to "Answer", "leave" to "Leave it", "give" to "Give to another agent",
        "request_changes" to "Ask for a change", "reopen" to "Reopen", "restart" to "Reopen and start", "archive" to "Archive",
    )
    val planned = TaskDetail(
        "t4", "Dark mode on phones", "builder", null, null, null, key = "T-4", column = "todo", changedAt = AT, start = Start(true, "2026-12-26T09:00:00Z"),
        text = "The colours of the start page are too bright at night.", history = byPerson.take(1), moves = moves("start_now" to null, "complete" to null, "archive" to "sure"), edits = listOf("who", "when", "check"),
    )
    val doing = TaskDetail(
        "t3", "Write the release notes", "builder", "c-builder", null, null, key = "T-3", column = "doing", changedAt = AT, history = byPerson, moves = moves("stop" to "sure"), edits = listOf("check"), tookSec = 95,
    )
    val asking = TaskDetail(
        "t2", "Compare three hosting plans", "builder", "c-builder", null, null, key = "T-2", column = "needs_you", changedAt = AT,
        need = need("question", "Asks you", "Which of the two plans?", listOf("The cheap one", "The fast one")), text = "Price, speed and where the computers stand.", history = byPerson,
        moves = moves("answer" to "words", "give" to "agent", "leave" to null, "archive" to "sure"), edits = listOf("who", "check"), check = true, tookSec = 340, cost = Cost(0.04),
    )
    val finished = finishedAs("t5")
    fun finishedAs(id: String) = TaskDetail(
        id, "Compare three hosting plans", "builder", "c-builder", "2026-12-25T18:40:00Z",
        Message("r", "builder", AT, false, listOf(TextPart("The table has all three.\n\n| Plan | Price |\n|---|---|\n| One | $12 |\n| Three | $7 |"), FilePart(1, "plans.png", true, 90_000), FilePart(2, "plans.html", false, 4_100), FilePart(3, "plans.pdf", false, 412_000)), "c-builder"),
        "The third plan is the cheapest.", "T-5", "done", null, AT, resultNew = true, text = "Price, speed and where the computers stand.", history = byPerson,
        moves = moves("request_changes" to "words", "reopen" to null, "restart" to null, "archive" to "sure"), tookSec = 840, cost = Cost(0.12, estimated = true),
    )
    /** Work with words from outside in it, in so many pieces. */
    fun starting(pieces: Int): TaskDetail {
        fun card(digest: String) = StartCard(
            "t6", "T-6", "Sum up the mails", "builder", "builder", null, AT, "start", "An agent read something from outside before giving this, so you are asked first.", "2026-12-26T09:00:00Z", null, "done", emptyList(), listOf("notes"),
            List(pieces) { n -> StartCard.Part(if (n == 0) "title" else "note", if (n == 0) null else "From T-3 · reviewer · Read them", if (n == 0) "This is task T-6. " else "", if (n == 0) "Sum up the mails" else "Mail $n says that the meeting moves to Friday.", n > 0, n > 0) }, digest,
        )
        return TaskDetail(
            "t6", "Sum up the mails", "builder", null, null, null, starting = card(startDigestOf(card(""))), key = "T-6", column = "needs_you", changedAt = AT,
            need = need("start", "Waits for you", "An agent gave this out.", emptyList()), moves = moves("start" to "finger", "start_now" to "finger", "leave" to null, "archive" to "sure"), edits = listOf("who", "check"),
        )
    }
}

/** All of a piece at once, as a small one stands on the screen. */
fun whole(card: Approval, piece: Int) = whole(card.digest, piece)
fun whole(digest: String, piece: Int) = Glimpse(digest, piece, 0, 100, 300, 100, 20)

/** Writes down what was pressed. */
class Pressed : Presses {
    val all = mutableListOf<String>()
    val drafts = mutableMapOf<ChatKey, Draft>()
    var shown: Shown? = null
    var picture: Shot? = Shot.There(Bitmap.createBitmap(300, 220, Bitmap.Config.ARGB_8888).also { it.eraseColor(0xFF6E8FB0.toInt()) })
    private fun said(what: String) { all += what }
    /** The real model of the notes, over a made-up Score. */
    val here by lazy { NotesHere { said("say $it") } }
    override val notes get() = here.notes
    override fun notePhotos(one: WrittenNote) = said("photos for ${one.title}")
    override fun noteTook(one: WrittenNote, picture: Bitmap) = said("took for ${one.title}")
    override fun notePicture(one: WrittenNote, uri: Uri, held: Any) = said("picture $uri")
    override fun shareToNote(share: Share, then: (String) -> Unit) = said("note of ${share.id}: ${this.share.words.text}")
    override fun show(what: Shown) {
        shown = what
        notes.show(what.at == At.YOU, what.page.takeIf { what.chat == null && what.task == null && what.screen == null })
    }
    override fun draft(key: ChatKey) = drafts.getOrPut(key, ::Draft)
    override fun send(key: ChatKey, isHome: Boolean) = said("send ${key.chatId} ${draft(key).text.text}${if (isHome) " from Home" else ""}")
    override fun takeBack(letter: Letter) = said("take back ${letter.text}")
    override fun sendAgain(letter: Letter) = said("send again ${letter.text}")
    override fun remove(key: ChatKey, file: Enclosed) = said("remove ${file.name}")
    override fun pickPhotos(key: ChatKey) = said("photos ${key.chatId}")
    override fun pickFiles(key: ChatKey) = said("files ${key.chatId}")
    override fun took(key: ChatKey, picture: Bitmap) = said("took ${key.chatId}")
    override fun older(key: ChatKey) = said("older ${key.chatId}")
    override fun seen(chatId: String, messageId: String) = said("seen $chatId $messageId")
    override fun stop(chatId: String, messageId: String) = said("stop $chatId $messageId")
    override fun add(chatId: String, messageId: String, agentId: String) = said("add $chatId $messageId $agentId")
    override fun answer(question: Question, chosen: List<String>) = said("answer ${question.id} $chosen")
    val replies = mutableMapOf<String, TextFieldState>()
    override fun reply(questionId: String) = replies.getOrPut(questionId, ::TextFieldState)
    val held = mutableListOf<FileAt>()
    override fun hold(file: FileAt) { held += file }
    override fun release(file: FileAt) { held -= file }
    override fun shot(file: FileAt) = picture
    override fun load(file: FileAt) = said("load ${file.name}")
    override fun save(file: FileAt) = said("save ${file.name}")
    var paper: Paper? = null
    /** The real model; what is drawn under Robolectric, a test says itself. */
    override val drawings = Drawings(CoroutineScope(Dispatchers.Main), Dispatchers.Unconfined) { "" }
    override fun paper(file: FileAt) = paper?.takeIf { it.file == file }
    override fun read(file: FileAt) = said("read ${file.name}")
    override fun act(task: TaskDetail, action: String, text: String?) = said("$action ${task.id} as of ${task.changedAt}${text?.let { ": $it" }.orEmpty()}")
    override fun edit(task: TaskDetail, change: TaskChange) = said("edit ${task.id} ${change.agentId} ${change.begins?.kind} ${change.check}")
    override fun opened(task: TaskDetail) = said("opened ${task.id}")
    val sawStart = mutableListOf<Pair<String, Glimpse>>()
    override fun sawStart(taskId: String, now: Glimpse) { sawStart += taskId to now }
    override fun start(taskId: String, now: Boolean) = said("start $taskId${if (now) " now" else ""}")
    override val newTask = TaskBox()
    override fun create() = said("create ${newTask.title.text}")
    override fun yes(task: NewTask, begins: When?) = said("yes ${task.title} ${begins?.kind}")
    override fun takeBack(task: NewTask) = said("take back ${task.title}")
    override fun browse(address: String) = said("browse $address")
    override val share = ShareBox()
    override fun sendShare(share: Share, to: ShareTo, name: String) = said("share ${share.id} to ${to.chatId} $name: ${this.share.words.text}")
    override fun shareToTask(share: Share, then: () -> Unit) { said("task of ${share.id}"); then() }
    override fun dropShare(share: Share) = said("drop ${share.id}")
    override fun closeShare() = said("close share")
    override fun toldOfApp(build: Int) = said("told of $build")
    override fun getApp(newest: Newest) = said("get ${newest.build}")
    override fun saveApp(newest: Newest) = said("save app ${newest.build}")

    override fun pauseAll() = said("pause all")
    override fun pause(agentId: String) = said("pause $agentId")
    override fun resumeAll() = said("resume all")
    override fun resume(agentId: String) = said("resume $agentId")
    override fun model(agentId: String, to: AgentModels.Item) = said("model $agentId ${to.model}")

    val screens = mutableStateMapOf<String, Watched>()
    /** Who looks at what now. */
    val watching = mutableMapOf<Any, Triple<String, Spot, Boolean>>()
    override fun watched(agentId: String) = screens[agentId] ?: Watched()
    override fun watch(who: Any, agentId: String, spot: Spot, isSeen: Boolean) { watching[who] = Triple(agentId, spot, isSeen) }
    override fun unwatch(who: Any) { watching -= who }
    override fun goOn() = said("go on")
    override fun stopScreen(agentId: String, run: String) = said("stop screen $agentId $run")

    /** Without what the screens do by themselves. */
    val byFinger get() = all.filterNot { it.startsWith("seen") || it.startsWith("older") || it.startsWith("load") }
    var settings = MadeUp.settings
    override fun scanned(text: String) = false
    override fun cancelLinking() { all += "cancel" }
    override fun unlock() { all += "unlock" }
    override fun again() { all += "again" }
    override fun linkAgain() { all += "link again" }
    override fun change(what: (PhoneSettings) -> PhoneSettings) { settings = what(settings); all += "change" }
    override fun lockAfter(minutes: Int) { all += "lock after $minutes" }
    override fun unlink() { all += "unlink" }
    override fun tellBy(way: Way) { all += "tell $way" }
    override fun lookAtRights() { all += "rights" }
    /** By the person's eye, not by a finger. */
    val saw = mutableListOf<Pair<String, Glimpse>>()
    override fun saw(approvalId: String, now: Glimpse) { saw += approvalId to now }
    override fun tick(approvalId: String, n: Int, on: Boolean) { all += "tick $approvalId $n $on" }
    override fun approve(approvalId: String, forJob: Boolean) { all += "approve $approvalId${if (forJob) " for the job" else ""}" }
    override fun refuse(approvalId: String) { all += "refuse $approvalId" }
    override fun look(id: String) { all += "look $id" }
    override fun sawNew() { all += "saw new" }
    var arrivals = 0
    override fun arrived() { arrivals += 1 }
    override fun say(sentence: String) { all += "say $sentence" }
}

/** For tests that aren't about the seal; `core` tests that one. */
object NoSealer : Sealer {
    override fun seal(plain: ByteArray) = plain
    override fun open(sealed: ByteArray) = sealed
}

fun newFolder(): File = Files.createTempDirectory("score-app-test").toFile().also { Runtime.getRuntime().addShutdownHook(Thread { it.deleteRecursively() }) }
