package app.score.companion

import android.graphics.Bitmap
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Road
import app.score.companion.files.painted
import app.score.companion.model.FileAt
import app.score.companion.model.Files
import app.score.companion.model.Reading
import app.score.companion.model.Shot
import java.time.Instant
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Pictures in memory: each on the screen is loaded once, however many there are, and the others don't fill the phone. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class FilesTest {
    private var asked = 0
    private var last: Ask? = null
    private val bytes = painted(Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888).also { it.eraseColor(0xFF336699.toInt()) }).first
    private val road = object : Road {
        override suspend fun ask(ask: Ask): Attempt { asked += 1; last = ask; return Attempt.Answer(200, false, "", bytes) }
        override fun close() = Unit
    }
    private fun files(room: Long) = Files(CoroutineScope(Dispatchers.Unconfined), Dispatchers.Unconfined, room) { }
        .also { it.reading = Reading(Door(listOf(Address("10.0.0.1", 1)), null, { road }), { Instant.EPOCH }) }
    private fun at(n: Int) = FileAt("c", "m", n, "p$n.png")

    /** As the screen does it: what it shows and doesn't have, it asks for. */
    private fun look(files: Files, shown: List<FileAt>) = repeat(20) { for (one in shown) if (files.shot(one) == null) files.load(one) }

    @Test
    fun `thirty pictures on one screen are asked for thirty times`() {
        val files = files(room = 5L * 100 * 100 * 4)
        val shown = List(30, ::at)
        shown.forEach(files::hold)
        look(files, shown)
        assertEquals(30, asked)
        assertTrue(shown.all { files.shot(it) is Shot.There })
        // Gone from the screen, only as many stay as there is room for: the last ones.
        shown.forEach(files::release)
        assertEquals(shown.takeLast(5), shown.filter { files.shot(it) != null })
    }

    @Test
    fun `a file of a task is asked for with the result it was read in`() {
        files(room = 1L).load(FileAt("c", "m 1", 2, "p.png", "st_1"))
        assertEquals("/app/v1/tasks/st_1/files/2" to "message=m%201", last?.run { path to query })
    }

    @Test
    fun `whatever is scrolled, nothing on the screen is dropped and the rest stays under its limit`() {
        val random = Random(4)
        val files = files(room = 8L * 100 * 100 * 4)
        var shown = emptyList<FileAt>()
        repeat(500) {
            val from = random.nextInt(60)
            val next = List(random.nextInt(1, 14)) { n -> at(from + n) }
            next.forEach(files::hold)
            shown.forEach(files::release)
            shown = next
            val before = asked
            look(files, shown)
            assertTrue(asked - before <= shown.size)
            assertTrue(shown.all { files.shot(it) is Shot.There })
            assertTrue((0..80).map(::at).count { files.shot(it) is Shot.There } <= maxOf(8, shown.size))
        }
    }
}
