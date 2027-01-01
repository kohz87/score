package app.score.companion

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.note.Drafts
import app.score.companion.core.note.Spot
import app.score.companion.core.talk.Outbox
import app.score.companion.files.painted
import app.score.companion.model.Inside
import app.score.companion.model.Notes
import app.score.companion.model.OpenNote
import app.score.companion.model.PageKind
import app.score.companion.model.Phone
import app.score.companion.model.Reading
import app.score.companion.ui.SheetKind
import java.io.File
import java.time.Instant
import kotlin.time.TestTimeSource
import kotlin.time.TimeSource
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow

private const val PLAN = "Projects/New hosting plan.md"
private val SIGN = MadeUpScore.SIGN

fun madeUpPicture(): ByteArray = painted(Bitmap.createBitmap(1_200, 620, Bitmap.Config.ARGB_8888).also { it.eraseColor(0xFF6E8FB0.toInt()); Canvas(it).drawCircle(860f, 200f, 90f, Paint().apply { color = 0xFFF3D27A.toInt() }); it.setHasAlpha(false) }).first

/** The notes of the mock-up. */
fun madeUpScore() = MadeUpScore().apply {
    val home = "Home/House rules.md"
    notes["Projects/Release 2.4.md"] = Kept("The move to the new server is in [[New hosting plan]].\n", changed = "2026-12-25T15:20:00Z")
    notes[home] = Kept("Nothing moves on a Friday.\n", changed = "2026-12-20T09:00:00Z")
    notes["Inbox/Ideas for the start page.md"] = Kept("A photo of the harbour.\n", tags = mutableListOf("ideas"), changed = "2026-12-23T09:00:00Z")
    val text = """
        **Take the small plan now.** It carries ten times today’s visitors, and we can move up in a *minute*.

        | Plan | A month | Memory |
        | --- | --- | --- |
        | Small | $6 | 2 GB |
        | Middle | $14 | 4 GB |
        | Large | $32 | 8 GB |

        ## Before we move

        - [x] Ask what a backup costs
        - [ ] Check if Tokyo is near enough
        - [ ] Tell the team about the bill, and that the old server stays on for two more weeks

        The date is in [[Release 2.4]], and how it works in [the guide](https://example.org/guide).

        PICTURE

        - Mails go out through another program
        - Pictures are 😀 large

        Write whatever you like here.

    """.trimIndent().replace("PICTURE", "$SIGN")
    notes[PLAN] = Kept(text, tags = mutableListOf("hosting", "decision"), properties = 2, linkedFrom = listOf("Projects/Release 2.4.md" to "The move to the new server is in New hosting plan."), pictures = sortedMapOf(text.indexOf(SIGN) to MadeUpScore.Picture("The harbour", "image/jpeg", madeUpPicture())))
    notes[PLAN]!!.put(text, "builder")
    files += "Projects/plans.pdf"
    for (one in listOf("Answers should be short, with the result first." to "Learned from a chat on 18 December", "Daniel is the contact for the hosting bill." to "From a mail, 12 December", "Nothing is sent to clients on a Friday evening." to "You said so on 4 December")) fact("lead", one.first, one.second)
    fact("builder", "The tests run before each commit.", "Learned from a task on 2 December")
}

/** One without a link or a lock. */
class PlainPhone(folder: File, override val time: TimeSource.WithComparableMarks = TimeSource.Monotonic) : Phone {
    override val name = ""
    override val timezone = "UTC"
    override val hasScreenLock = false
    override val lock = AppLock { 0 }
    override fun now(): Instant = Instant.EPOCH
    override val vault = Vault(File(folder, "files"))
    override val outbox = Outbox(SealedFile(File(folder, "outbox"), NoSealer, 9_000_000), vault, { 0 }, Dispatchers.Unconfined)
    override val drafts = Drafts(SealedFile(File(folder, "notes"), NoSealer, 9_000_000), Vault(File(folder, "note-files")), Dispatchers.Unconfined)
    override fun link(): LinkRecord? = null
    override fun keep(record: LinkRecord) = Unit
    override fun identity(): PhoneIdentity? = null
    override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = error("Not here")
    override suspend fun approve(title: String, bytes: ByteArray, why: String) = error("Not here")
    override fun forget() = Unit
}

/** The real model over a made-up Score, on the thread of the screen. */
class NotesHere(val score: MadeUpScore = madeUpScore(), private val folder: File = newFolder(), io: CoroutineDispatcher = Dispatchers.Unconfined, wrap: (Phone) -> Phone = { it }, say: (String) -> Unit) {
    var isThere = true
    /** Before anything else; null: as it should be. */
    var says: suspend (Ask) -> Attempt? = { null }
    val asked = mutableListOf<String>()
    private val road = object : Road {
        override suspend fun ask(ask: Ask): Attempt {
            asked += "${ask.method} ${ask.path.removePrefix("/app/v1")}"
            return if (!isThere) Attempt.Silence(Failure(Why.NO_ANSWER, "C")) else says(ask) ?: score.answer(ask) ?: error("Nobody answers ${ask.path}")
        }
        override fun close() = Unit
    }
    /** Of the model; the delays between go by the thread of the screen. */
    val time = TestTimeSource()
    val phone: Phone = wrap(PlainPhone(folder, time))
    val state = MutableStateFlow(Inside())
    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    val notes = Notes(phone, state, scope, io, say)
    /** The app ends, whatever is on its way. */
    fun end() = scope.cancel()
    init {
        notes.watch()
        notes.begin(Reading(Door(listOf(Address("10.0.0.1", 1)), null, { road }), phone::now))
    }
}

private fun page(kind: PageKind, about: String = "", sheet: SheetKind? = null, inside: Inside = MadeUpYou.inside, pressed: Pressed.() -> Unit = {}, go: ComposeTestRule.() -> Unit = {}) =
    TaskScreen({ MadeUpYou.nav(kind, about, sheet) }, inside, { hereNow = here; pressed() }, go)
private fun ComposeTestRule.reach(words: String) { onNode(hasScrollToIndexAction()).performScrollToNode(hasText(words, substring = true)) }
private fun ComposeTestRule.press(vararg words: String) = words.forEach { onNode((hasText(it) or hasContentDescription(it)) and hasClickAction()).performClick() }
private val OpenNote.ofTable get() = laid.ids.first { laid.grid(it) != null }
/** Of the screen that is drawn now. */
private lateinit var hereNow: NotesHere
private fun Pressed.open(vararg folders: String) = folders.forEach { notes.open[it] = true }

val noteScreens: Map<String, TaskScreen> = mapOf(
    "knowledge" to page(PageKind.KNOWLEDGE, pressed = { open("Projects") }),
    "knowledge-memory" to page(PageKind.KNOWLEDGE, pressed = { open("Memory", "Inbox") }) { reach("builder") },
    "knowledge-tag" to page(PageKind.KNOWLEDGE, pressed = { notes.tag = "hosting" }),
    "knowledge-found" to page(PageKind.KNOWLEDGE, pressed = { notes.words.edit { append("server") } }) { mainClock.advanceTimeBy(400); waitUntil(5_000) { onAllNodes(hasText("notes", substring = true)).fetchSemanticsNodes().isNotEmpty() } },
    "knowledge-old" to page(PageKind.KNOWLEDGE, pressed = { here.says = { Attempt.Answer(404, true, """{"error":{"code":"not_found","message":"Couldn’t find that."}}""") } }),
    "note" to page(PageKind.NOTE, PLAN),
    "note-end" to page(PageKind.NOTE, PLAN) { reach("Linked from") },
    "note-writing" to page(PageKind.NOTE, PLAN) { onNodeWithContentDescription("Write").performClick() },
    "note-table" to page(PageKind.NOTE, PLAN) { runOnIdle { hereNow.notes.saving.find(PLAN)!!.page!!.run { go = Spot(ofTable, Spot.END, 1, 1) } } },
    "note-picture" to page(PageKind.NOTE, PLAN) { reach("Mails go out"); onNodeWithContentDescription("The harbour", substring = true).performClick() },
    "note-link" to page(PageKind.NOTE, PLAN) { onNodeWithContentDescription("Write").performClick(); onNodeWithContentDescription("Link a note").performClick() },
    "note-find" to page(PageKind.NOTE, PLAN) { press("Find") },
    "note-files" to page(PageKind.NOTE, PLAN) { press("Files") },
    "note-more" to page(PageKind.NOTE, PLAN) { press("More") },
    "note-move" to page(PageKind.NOTE, PLAN) { press("More", "Move to another folder") },
    "note-tag" to page(PageKind.NOTE, PLAN) { press("More", "Add a tag") },
    "note-photo" to page(PageKind.NOTE, PLAN) { onNodeWithContentDescription("Write").performClick(); onNodeWithContentDescription("Photo").performScrollTo().performClick() },
    "note-waits" to page(PageKind.NOTE, PLAN) { runOnIdle { hereNow.isThere = false; hereNow.notes.saving.find(PLAN)!!.let { it.page!!.run { write(ofTable, 1, 1, "$7") }; hereNow.notes.saving.send(it) } } },
    "note-choice" to page(PageKind.NOTE, PLAN) { runOnIdle { hereNow.notes.saving.find(PLAN)!!.let { hereNow.score.note(PLAN).run { put(text.replace("$6", "$5")) }; it.page!!.run { write(ofTable, 1, 1, "$7") }; hereNow.notes.saving.send(it) } } },
    "versions" to page(PageKind.VERSIONS, PLAN),
    "version" to page(PageKind.VERSIONS, PLAN) { onNodeWithText("Made", substring = true).performClick() },
    "deleted" to page(PageKind.DELETED, pressed = { here.score.apply { deleted["a1b2c3d"] = "Inbox/Old shopping list.md" to Kept("Milk") } }),
    "quick-note" to page(PageKind.QUICK_NOTE) { onNodeWithContentDescription("Text of the note").performTextInput("- [ ] Ask about the lamp") },
    "memory" to page(PageKind.MEMORY, "lead"),
    "memory-correct" to page(PageKind.MEMORY, "lead") { onNodeWithText("Correct").performClick() },
    "memory-forgotten" to page(PageKind.MEMORY, "lead") { onNodeWithText("Forget").performClick() },
    "memory-stayed" to page(PageKind.MEMORY, "lead", pressed = { here.says = { if (it.path.endsWith("/forget")) Attempt.Answer(409, true, """{"error":{"code":"not_forgotten","message":"It is still there."}}""") else null } }) { onNodeWithText("Forget").performClick(); runOnIdle { hereNow.notes.remembered.leave() } },
    "note-line" to page(PageKind.NOTE, PLAN) { runOnIdle { hereNow.notes.saving.find(PLAN)!!.let { hereNow.score.note(PLAN).run { put(text.replace("$6", "$5")) }; it.isAsked = true; it.page!!.run { write(ofTable, 1, 1, "$7") }; hereNow.notes.saving.send(it) } } },
    "memory-outside" to page(PageKind.MEMORY, "builder", pressed = { here.score.kept = "outside" }),
)
