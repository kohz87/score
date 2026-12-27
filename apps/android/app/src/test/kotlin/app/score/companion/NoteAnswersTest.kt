package app.score.companion

import android.os.Looper
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stand
import java.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What Score says beside a yes, or in place of it: that a note is closed to agents now, and that something is still remembered. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class NoteAnswersTest {
    private val said = mutableListOf<String>()
    private val score = MadeUpScore().apply { notes[PATH] = Kept("First line\n") }
    private val here = NotesHere(score, say = said::add)
    private val notes get() = here.notes
    private val closed = "Agents can’t read this note now. You can open it to them on the web."

    private fun pass(ms: Long) = repeat((ms / 100).toInt()) { here.time += 100.milliseconds; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)) }
    private fun open() = notes.show(true, Page(PageKind.NOTE, PATH)).also { pass(100) }.let { notes.saving.find(PATH)!! }
    private fun also(end: String, more: String) { here.says = { ask: Ask -> if (ask.method == "POST" && ask.path.endsWith(end)) (score.answer(ask) as Attempt.Answer).let { Attempt.Answer(it.status, true, it.body.trimEnd().removeSuffix("}") + ",$more}") } else null } }

    @Test
    fun `a note that is closed to agents now is said once, with each way to come there`() {
        fun told(what: String) { pass(3_000); assertEquals("$what: $said", 1, said.count { closed in it }); assertTrue("Nothing takes its place: $said", closed in said.last()); said.clear() }
        also("/notes/move", "\"nowHidden\":true")
        notes.move(open(), "Home")
        told("Moved")
        val one = notes.saving.find("Home/Written.md")!!
        notes.saving.name(one, "Another name")
        notes.saving.named(one)
        told("Named")
        also("/notes/restore", "\"nowHidden\":true")
        val path = one.draft.path!!
        score.note(path).put("Second\n", "builder")
        notes.restore(one, score.note(path).versions.last().commit) { }
        told("Restored")
        also("/notes", "\"nowHidden\":true")
        notes.show(true, Page(PageKind.QUICK_NOTE))
        notes.quick().page!!.run { toEnd(); laid.ids.last().let { field(it).edit { append("Milk") }; hear(it) } }
        notes.save(notes.quick())
        told("New")
        also("/notes/bring-back", "\"nowHidden\":true")
        score.deleted["a1b2c3d"] = "Inbox/Old.md" to score.Kept("x")
        notes.bringBack("Inbox/Old.md", "a1b2c3d")
        told("Brought back")
        // An older Score says nothing of it.
        here.says = { null }
        notes.move(one, "Home/Deep")
        pass(1_000)
        assertFalse("$said", said.any { closed in it })
    }

    @Test
    fun `what was written on a deleted note names that one when it becomes a note`() {
        val one = open()
        score.notes.remove(PATH)
        one.page!!.run { toEnd(); laid.ids.last().let { field(it).edit { append("Mine") }; hear(it) } }
        pass(3_000)
        assertTrue(one.stand is Stand.Gone)
        val made = mutableListOf<String>()
        here.says = { ask -> if (ask.method == "POST" && ask.path.endsWith("/notes")) made += ask.json!!; null }
        notes.saving.asNew(one)
        pass(1_000)
        assertTrue("$made", made.single().contains("\"from\":\"$PATH\""))
    }

    @Test
    fun `a memory that Score couldn’t forget stays, says so, and can be tried again`() {
        score.fact("lead", "One", "Learned")
        val own = notes.remembered
        notes.show(true, Page(PageKind.MEMORY, "lead"))
        pass(200)
        val asked = mutableListOf<String>()
        here.says = { ask -> if (ask.path.endsWith("/forget")) { asked += ask.json!!; Attempt.Answer(409, true, """{"error":{"code":"not_forgotten","message":"It is still there."}}""") } else null }
        own.forget("lead", own.linesOf("lead").single())
        pass(9_000)
        val line = own.linesOf("lead").single()
        assertTrue(own.hasStayed(line))
        assertFalse(own.isGone(line) || own.isGoing(line))
        assertTrue("Not asked again by itself", here.phone.drafts.forgets.isEmpty())
        own.forget("lead", line)
        assertTrue("Undo stands there again", own.isGoing(line) && !own.hasStayed(line))
        pass(9_000)
        assertEquals("Another press, another key", 2, asked.toSet().size)
        here.says = { null }
        own.forget("lead", own.linesOf("lead").single())
        pass(9_000)
        assertEquals(emptyList<Any>(), own.linesOf("lead"))
    }

    private companion object { const val PATH = "Inbox/Written.md" }
}
