package app.score.companion

import android.graphics.Bitmap
import androidx.compose.foundation.text.input.TextFieldState
import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.digestOf
import app.score.companion.core.api.Agent
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.Chat
import app.score.companion.core.api.Device
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.GaveOut
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.Need
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.api.Question
import app.score.companion.core.api.StepsPart
import app.score.companion.core.api.Start
import app.score.companion.core.api.Task
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.TextPart
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Place
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Talk
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Draft
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.model.Shot
import app.score.companion.model.Shown
import app.score.companion.ui.Presses
import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.LocalDateTime

/** The made-up world of the mock-up, as Score would tell it. */
object MadeUp {
    val now: LocalDateTime = LocalDateTime.of(2026, 12, 25, 19, 42)
    private const val AT = "2026-12-25T18:40:00Z"
    private fun agent(id: String, role: String, color: String, shape: String, state: String = "idle") = Agent(id, id, role, color, shape, state, null)
    private fun chat(id: String, name: String, agentId: String? = null, members: List<String> = emptyList(), working: List<String> = emptyList(), last: Chat.Last? = null) =
        Chat(id, if (agentId == null) "room" else "agent", name, agentId, members, 0, working, false, last)
    private fun task(title: String, column: String, agentId: String?, note: String?, start: Start? = null, need: Need? = null, said: String? = null, gaveOut: List<GaveOut> = emptyList()) =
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
    fun waits(need: Need, said: String) = OtherWaiting("needs:${need.kind}", "A task of builder waits for you.", null, OtherWaiting.About("Move the notes", said, need))
    val outcome = Outcome.There("t1", TaskDetail("t1", "What made search slow", "lead", "c-lead", "2026-12-25T18:41:00Z", said[1]))
}

/** All of a piece at once, as a small one stands on the screen. */
fun whole(card: Approval, piece: Int) = Glimpse(card.digest, piece, 0, 100, 300, 100, 20)

/** Writes down what was pressed. */
class Pressed : Presses {
    val all = mutableListOf<String>()
    val drafts = mutableMapOf<ChatKey, Draft>()
    var shown: Shown? = null
    var picture: Shot? = Shot.There(Bitmap.createBitmap(300, 220, Bitmap.Config.ARGB_8888).also { it.eraseColor(0xFF6E8FB0.toInt()) })
    private fun said(what: String) { all += what }
    override fun show(what: Shown) { shown = what }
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
    override fun outcome(taskId: String?) = said("outcome $taskId")
    val replies = mutableMapOf<String, TextFieldState>()
    override fun reply(questionId: String) = replies.getOrPut(questionId, ::TextFieldState)
    val held = mutableListOf<FileAt>()
    override fun hold(file: FileAt) { held += file }
    override fun release(file: FileAt) { held -= file }
    override fun shot(file: FileAt) = picture
    override fun load(file: FileAt) = said("load ${file.name}")
    override fun save(file: FileAt) = said("save ${file.name}")
    override fun browse(address: String) = said("browse $address")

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
    override fun approve(approvalId: String) { all += "approve $approvalId" }
    override fun refuse(approvalId: String) { all += "refuse $approvalId" }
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
