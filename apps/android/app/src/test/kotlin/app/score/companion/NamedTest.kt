package app.score.companion

import android.graphics.Bitmap
import app.score.companion.core.api.Message
import app.score.companion.core.words.DrawnKind
import app.score.companion.files.painted
import app.score.companion.model.FileAt
import app.score.companion.model.Shot
import app.score.companion.ui.Piece
import app.score.companion.ui.piecesOf
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Pictures, drawings and pages that a reply names: from Score's answer to what stands in the chat. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class NamedTest {
    private val score = MadeUpDrawn()
    private val png = painted(Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888).also { it.eraseColor(0xFF336699.toInt()) }).first
    private fun at(n: Int, taskId: String? = null) = FileAt("c 1", "m/1", n, "p", taskId, isNamed = true)

    @Test
    fun `each comes by its number and is what it is, whatever its name says`() = runTest {
        score.files["0"] = MadeUpDrawn.Kept("picture", "Photo", png)
        score.files["1"] = MadeUpDrawn.Kept("drawing", "Costs + 100% é", "<svg><path/></svg>".toByteArray())
        score.files["2"] = MadeUpDrawn.Kept("page", "", "<p>a few words".toByteArray())
        score.files["3"] = MadeUpDrawn.Kept("film", "x", png)
        score.files["4"] = MadeUpDrawn.Kept("drawing", "x", "<svg><!ENTITY a 'b'></svg>".toByteArray())
        val files = score.files(backgroundScope, StandardTestDispatcher(testScheduler))
        for (n in 0..5) files.load(at(n))
        files.load(at(1, "st 1"))
        runCurrent()
        assertTrue(files.shot(at(0)) is Shot.There)
        val drawing = (files.shot(at(1)) as Shot.Page).drawn
        assertEquals(Triple(DrawnKind.DRAWING, "Costs + 100% é", "<svg><path/></svg>"), Triple(drawing.kind, drawing.title, drawing.text))
        assertEquals(DrawnKind.PAGE to "Page", (files.shot(at(2)) as Shot.Page).drawn.run { kind to title })
        for (n in 3..4) assertEquals("This phone can’t show it. Open Score to see it.", (files.shot(at(n)) as Shot.Not).sentence)
        assertEquals("This file isn’t there any more.", (files.shot(at(5)) as Shot.Not).sentence)
        assertEquals("chats/c%201/messages/m%2F1/drawn/0", score.asked.first())
        assertEquals("tasks/st%201/drawn/1?message=m%2F1", score.asked.last())
    }

    @Test
    fun `when Score is busy it is asked again after a second, and not for ever`() = runTest {
        score.files["0"] = MadeUpDrawn.Kept("picture", "Photo", png)
        score.busy = 2
        val files = score.files(backgroundScope, StandardTestDispatcher(testScheduler))
        files.load(at(0))
        runCurrent()
        assertEquals(1 to Shot.Coming, score.asked.size to files.shot(at(0)))
        advanceTimeBy(2_001)
        assertTrue(files.shot(at(0)) is Shot.There)
        score.busy = 99
        files.load(at(1))
        advanceTimeBy(60_000)
        assertEquals(3 + 5, score.asked.size)
        assertEquals("Score is busy. Press to try again.", (files.shot(at(1)) as Shot.Not).sentence)
    }

    private fun pieces(message: String) = piecesOf(Json { ignoreUnknownKeys = true }.decodeFromString<Message>(message)).map { one ->
        when (one) {
            is Piece.Picture -> "picture ${one.named.n} ${one.named.words}"
            is Piece.Drawing -> "drawn ${one.drawn.title}"
            is Piece.Words -> "words"
            is Piece.Own -> "own"
            else -> one::class.simpleName!!
        }
    }

    /** A sign that turns the writing round stands in the name. */
    private val name = "![the ${0x202e.toChar()}costs](a.svg)"
    private val drawn = ""","drawn":[{"n":4,"from":6,"to":${6 + name.length},"words":"the ${0x202e.toChar()}costs","kind":"drawing","new":true}]"""
    private fun message(writing: Boolean = false, more: String = drawn, agent: String = "\"b\"", others: Boolean = false) =
        """{"id":"m","agentId":$agent,"at":"2026-12-25T18:40:00Z","writing":$writing,"parts":[{"kind":"text","text":"Look: $name\n\n```mermaid\npie\n```","fromOthers":$others$more}]}"""

    @Test
    fun `Score says where it stands, and without that the words stay as they are`() {
        assertEquals(listOf("words", "picture 4 the costs", "drawn Diagram"), pieces(message()))
        assertEquals(listOf("words", "drawn Diagram"), pieces(message(more = "")))
        // Nothing of somebody else, nothing of the person's own, and nothing before it is done.
        assertEquals(listOf("words"), pieces(message(others = true)))
        assertEquals(listOf("own"), pieces(message(agent = "null")))
        assertEquals(listOf("words", "drawn Diagram", "Writing"), pieces(message(writing = true)))
    }
}
