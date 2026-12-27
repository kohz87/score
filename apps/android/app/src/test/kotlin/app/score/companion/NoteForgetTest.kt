package app.score.companion

import android.os.Looper
import app.score.companion.core.Base64Url
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.model.AppModel
import app.score.companion.model.LinkStep
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Phone
import app.score.companion.model.Reading
import app.score.companion.model.Stage
import java.io.File
import java.time.Duration
import kotlin.random.Random
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Forgetting is final in Score, so when in doubt nothing is forgotten: when the app ends, when words stand there twice, and when the phone gives up its link. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class NoteForgetTest {
    private val said = mutableListOf<String>()
    private val score = MadeUpScore()
    private val left get() = score.memory["lead"].orEmpty().map { it.text }

    private inner class Started(folder: File) {
        val here = NotesHere(score, folder, say = said::add)
        val own = here.notes.remembered
        init { here.notes.show(true, Page(PageKind.MEMORY, "lead")); pass(200) }
        fun pass(ms: Long) = repeat((ms / 100).toInt()) { here.time += 100.milliseconds; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)) }
    }

    @Test
    fun `one of two alike was pressed and the app ends - nothing is forgotten at the next start`() {
        listOf("Same", "Same", "Other").forEach { score.fact("lead", it, "Learned") }
        val folder = newFolder()
        Started(folder).run { own.forget("lead", own.linesOf("lead").first { it.fact.text == "Same" }); pass(2_000); here.end() }
        Started(folder).pass(9_000)
        assertEquals(listOf("Same", "Same", "Other"), left)
    }

    @Test
    fun `the same words once more since the app ended - nothing is forgotten, and it is said`() {
        score.fact("lead", "Same", "Learned")
        val folder = newFolder()
        Started(folder).run { own.forget("lead", own.linesOf("lead").single()); pass(2_000); here.end() }
        score.fact("lead", "Same", "Learned again")
        Started(folder).pass(3_000)
        assertEquals(listOf("Same", "Same"), left)
        assertEquals(1, said.count { "more than once now" in it })
    }

    @Test
    fun `in any order of Forget, Undo, waiting and ends of the app, only what was pressed everywhere is forgotten`() {
        for (seed in 1..60) {
            val random = Random(seed)
            val folder = newFolder()
            score.memory.clear()
            val start = List(random.nextInt(2, 7)) { "Words ${random.nextInt(3)}" }.onEach { score.fact("lead", it, "Learned") }
            var now = Started(folder)
            /** Pressed and not undone, by the words and which of them. */
            val pressed = HashSet<Pair<String, Int>>()
            /** Of these all stood pressed at some time, and that long. */
            val mayGo = HashSet<String>()
            fun note() { for (words in start.toSet()) if (start.indices.count { start[it] == words } == pressed.count { it.first == words }) mayGo += words else if (words in left) mayGo -= words }
            repeat(random.nextInt(3, 20)) {
                val lines = now.own.linesOf("lead")
                when (random.nextInt(5)) {
                    0, 1 -> lines.randomOrNull(random)?.takeIf { !now.own.isGone(it) }?.let { now.own.forget("lead", it); pressed += it.fact.text to it.key.n }
                    2 -> lines.randomOrNull(random)?.takeIf { now.own.isGoing(it) }?.let { now.own.undo(it); pressed -= it.fact.text to it.key.n }
                    3 -> { note(); now.pass(random.nextLong(100, 9_000)) }
                    else -> { note(); now.here.end(); now = Started(folder); pressed.clear(); now.pass(500) }
                }
                note()
                val gone = start.toSet() - left.toSet()
                assertTrue("seed $seed: $gone went, and only $mayGo may", mayGo.containsAll(gone))
                assertTrue("seed $seed", start.toSet().all { words -> left.count { it == words }.let { n -> n == 0 || n == start.count { it == words } } })
            }
            now.here.end()
        }
    }

    /** The app's own way out: `forget` is what Score does with that. */
    private fun unlinked(forget: suspend (Ask) -> Attempt?): Pair<List<String>, String?> {
        score.memory.clear()
        listOf("One", "Two").forEach { score.fact("lead", it, "Learned") }
        var record: LinkRecord? = LinkRecord(Base64Url.of(ByteArray(32) { 7 }), listOf(Address("10.0.0.1", 1)), null)
        val phone = object : Phone by PlainPhone(newFolder()) {
            override val hasScreenLock = true
            override fun link() = record
            override fun identity() = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
            override fun forget() { record = null }
        }
        val asked = mutableListOf<String>()
        val road = object : Road {
            override suspend fun ask(ask: Ask): Attempt {
                val words = "${ask.method} ${ask.path.removePrefix("/app/v1")}"
                if (words.startsWith("DELETE") || words.endsWith("/forget")) asked += words
                return when {
                    words.endsWith("/forget") -> forget(ask) ?: score.answer(ask)!!
                    words.startsWith("DELETE") -> Attempt.Answer(204, false, "")
                    else -> score.answer(ask) ?: MadeUpScore.refused(404, "not_found", "Not here.")
                }
            }
            override fun close() = Unit
        }
        val model = AppModel(phone, { link, _ -> Reading(Door(link.home, link.outside, { road }), phone::now) }, Dispatchers.Unconfined)
        fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))
        model.cameToScreen()
        pass(500)
        model.unlocked()
        pass(500)
        model.notes.show(true, Page(PageKind.MEMORY, "lead"))
        pass(500)
        model.notes.remembered.run { forget("lead", linesOf("lead")[0]) }
        pass(1_000)
        model.unlink()
        pass(12_000)
        assertEquals("The phone gave up the link", null, record)
        return asked to ((model.stage.value as Stage.Linking).step as LinkStep.Ready).trouble?.sentence
    }

    @Test
    fun `unlinking sends what is to be forgotten before Score is told`() {
        val (asked, trouble) = unlinked { null }
        assertEquals(listOf("POST /memory/lead/forget", "DELETE /device"), asked)
        assertEquals(listOf("Two"), left)
        assertEquals(null, trouble)
    }

    @Test
    fun `what Score didn't forget before the link went is said, and it isn't waited for without end`() {
        for (answer in listOf<suspend (Ask) -> Attempt?>({ awaitCancellation() }, { Attempt.Silence(Failure(Why.NO_ANSWER, "C")) }, { MadeUpScore.refused(409, "not_forgotten", "It is still there.") })) {
            val (asked, trouble) = unlinked(answer)
            assertEquals("DELETE /device", asked.last())
            assertEquals("Something you pressed Forget on may still be remembered. Look for it on the web, under Knowledge.", trouble)
            assertEquals(listOf("One", "Two"), left)
        }
    }
}
