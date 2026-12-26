package app.score.companion

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import app.score.companion.core.api.Question
import app.score.companion.core.keep.CantRead
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Told
import app.score.companion.model.AppModel
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Content
import app.score.companion.model.NoPicture
import app.score.companion.model.Picked
import app.score.companion.model.Shown
import app.score.companion.model.Stage
import java.io.File
import java.io.InputStream
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** What the person writes: in its box, waiting, on its way, and never lost. */
@OptIn(ExperimentalCoroutinesApi::class)
class WritingTest : MadeUpLive() {
    @Test
    fun `written without Score it waits, and goes by itself and once when Score is there again`() = test {
        val model = start()
        isThere = false
        lines.close()
        asksOf(5_000)
        model.write("One")
        model.write("Two")
        asksOf(60_000)
        assertEquals(listOf("One", "Two"), model.inside.value.letters.map { it.text })
        assertTrue(model.inside.value.connection is Connection.NotReached)
        assertTrue(sent.isEmpty())
        lines = Channel(Channel.UNLIMITED)
        isThere = true
        asksOf(70_000)
        assertEquals(listOf("One", "Two"), sent.map { Regex(""""text":"(\w+)"""").find(it)!!.groupValues[1] })
        assertTrue(sent.all { """"home":true""" in it && """"topicId":"t"""" in it })
        assertTrue(model.inside.value.letters.isEmpty())
        // Shown until the chat itself has them.
        assertEquals(listOf("One", "Two"), model.inside.value.waitingIn(MAIN).map { it.text })
        model.leftScreen()
    }

    @Test
    fun `taken back it stands in the box again, before what was written since`() = test {
        isThere = false
        val model = start()
        // The main chat isn't known yet, a chat is.
        val room = ChatKey("r")
        model.write("One", room)
        runCurrent()
        model.writing.boxes.draft(room).text.setTextAndPlaceCursorAtEnd("New")
        model.writing.takeBack(model.inside.value.letters.single())
        runCurrent()
        assertEquals("One\nNew", model.writing.boxes.draft(room).text.text.toString())
        assertTrue(model.inside.value.letters.isEmpty())
        model.leftScreen()
    }

    @Test
    fun `a file that is too large, empty or no picture isn't added, and says so`() = test {
        val model = start()
        val room = ChatKey("r")
        val endless = object : InputStream() {
            override fun read() = 1
            override fun read(b: ByteArray, off: Int, len: Int) = len
        }
        for ((from, says) in listOf<Pair<() -> Content, String>>(
            { Content("big.pdf", false, endless) } to "larger than 25 MB",
            { Content("none.txt", false, ByteArray(0).inputStream()) } to "is empty",
            { throw NoPicture() } to "couldn’t be read as a picture",
            { throw SecurityException() } to "couldn’t be read",
        )) {
            model.writing.boxes.add(room, listOf(Picked("It", from)))
            runCurrent()
            assertTrue(model.inside.value.notice!!, says in model.inside.value.notice!!)
        }
        assertTrue(model.writing.boxes.draft(room).files.isEmpty())
        assertEquals(emptyList<String>(), File(folder, "files").list().orEmpty().toList())
        model.writing.boxes.add(room, List(12) { Picked("f$it") { Content("f$it.txt", false, "x".byteInputStream()) } })
        runCurrent()
        assertEquals(10, model.writing.boxes.draft(room).files.size)
        assertTrue(model.inside.value.notice!!.startsWith("One message takes 10 files"))
        model.leftScreen()
    }

    @Test
    fun `unlinked, what waited is gone from the phone`() = test {
        val model = start()
        isThere = false
        model.writing.boxes.add(MAIN, listOf(Picked("f") { Content("f.txt", false, "secret".byteInputStream()) }))
        runCurrent()
        model.write("Secret")
        runCurrent()
        assertTrue(File(folder, "outbox").exists() && File(folder, "files").list()!!.isNotEmpty())
        model.unlink()
        asksOf(10_000)
        assertNull(phone.link())
        assertTrue(folder.walk().none(File::isFile))
        assertTrue(model.inside.value.letters.isEmpty())
        assertEquals("", model.writing.boxes.draft(MAIN).text.text.toString())
    }

    private fun box(model: AppModel, key: ChatKey = ROOM) = model.writing.boxes.draft(key)
    private fun texts() = sent.map { Regex(""""text":"([^"]*)"""").find(it)!!.groupValues[1] }
    private fun posts() = asked.count { it.second.startsWith("POST /chats/") && it.second.endsWith("/messages") }

    @Test
    fun `what stands in the boxes is there after another start, and nothing of it lies open on the phone`() = test {
        val model = start()
        box(model).text.setTextAndPlaceCursorAtEnd("half a sen")
        model.writing.boxes.reply("q").setTextAndPlaceCursorAtEnd("an answer")
        model.writing.boxes.reply("gone").setTextAndPlaceCursorAtEnd("to a question that is no more")
        model.writing.boxes.add(ROOM, listOf(Picked("f") { Content("f.txt", false, "x".byteInputStream()) }))
        runCurrent()
        // Nothing but the leaving stores this one.
        box(model, MAIN).text.setTextAndPlaceCursorAtEnd("and here")
        model.leftScreen()
        runCurrent()
        phone = MadeUpPhone()
        val next = start()
        assertEquals("and here", box(next, MAIN).text.text.toString())
        assertEquals("half a sen", box(next).text.text.toString())
        assertEquals(listOf("f.txt"), box(next).files.map { it.name })
        assertEquals("an answer", next.writing.boxes.reply("q").text.toString())
        assertEquals("", next.writing.boxes.reply("gone").text.toString())
        // Sent, it is out of the box for good, and its answer too.
        assertTrue(next.writing.send(ROOM, false))
        next.talking!!.answer(next.inside.value.waiting.single() as Question, listOf("an answer"))
        next.leftScreen()
        advanceTimeBy(20_000)
        phone = MadeUpPhone()
        val last = start()
        assertEquals("", box(last).text.text.toString())
        assertTrue(box(last).files.isEmpty())
        assertEquals("", last.writing.boxes.reply("q").text.toString())
        assertEquals(listOf("half a sen"), texts())
        last.leftScreen()
    }

    @Test
    fun `a file taken out of the box is off the phone`() = test {
        val model = start()
        model.writing.boxes.add(ROOM, listOf(Picked("f") { Content("f.txt", false, "x".byteInputStream()) }))
        runCurrent()
        assertEquals(1, File(folder, "files").list()!!.size)
        model.writing.boxes.remove(ROOM, box(model).files.single())
        runCurrent()
        assertEquals(0, File(folder, "files").list()!!.size)
        model.leftScreen()
    }

    @Test
    fun `when the phone can't read its link and its outbox, nothing is deleted, the person hears it, and it tries again`() = test {
        isThere = false
        val model = start()
        model.write("Waits", ROOM)
        runCurrent()
        model.leftScreen()
        advanceTimeBy(20_000)
        val lies = File(folder, "outbox").readBytes().toList()
        phone = MadeUpPhone()
        sealer.works = false
        isThere = true
        val next = start()
        assertEquals(Stage.CantRead, next.stage.value)
        assertTrue(next.inside.value.cantReadLetters)
        advanceTimeBy(120_000)
        assertEquals(Stage.CantRead, next.stage.value)
        assertEquals(lies, File(folder, "outbox").readBytes().toList())
        sealer.works = true
        next.again()
        runCurrent()
        advanceTimeBy(5_000)
        assertEquals(Stage.Inside, next.stage.value)
        assertEquals(listOf("Waits"), texts())
        next.leftScreen()
    }

    @Test
    fun `an outbox that can't be read alone takes nothing in, keeps the words in their box, and opens by itself`() = test {
        isThere = false
        val model = start()
        model.write("Before", ROOM)
        runCurrent()
        model.leftScreen()
        advanceTimeBy(20_000)
        isThere = true
        phone = MadeUpPhone(readsLink = true)
        sealer.works = false
        val next = start()
        assertEquals(Stage.Inside, next.stage.value)
        assertTrue(next.inside.value.cantReadLetters)
        next.write("After", ROOM)
        runCurrent()
        assertEquals("After", box(next).text.text.toString())
        assertTrue(next.inside.value.notice!!, "can’t read" in next.inside.value.notice!!)
        next.writing.boxes.add(ROOM, listOf(Picked("f") { Content("f.txt", false, "x".byteInputStream()) }))
        runCurrent()
        assertTrue(box(next).files.isEmpty())
        sealer.works = true
        advanceTimeBy(70_000)
        assertFalse(next.inside.value.cantReadLetters)
        assertEquals(listOf("Before"), texts())
        // What was typed meanwhile is still there.
        assertEquals("After", box(next).text.text.toString())
        next.leftScreen()
    }

    @Test
    fun `ten seconds after the person left, what is on its way ends`() = test {
        says = { if (it.path.endsWith("/messages") && it.method == "POST") { delay(9_000); silence } else null }
        val model = start()
        model.write("One", ROOM)
        runCurrent()
        assertEquals(1, posts())
        val left = clock.scheduler.currentTime
        // Its answer would take 9 more seconds, and the door tries every way once more after it.
        advanceTimeBy(8_000)
        model.leftScreen()
        var ended = false
        says = { if (it.path.endsWith("/messages") && it.method == "POST") try { delay(60_000); silence } finally { ended = true } else null }
        advanceTimeBy(9_900)
        val before = posts()
        assertEquals(2, before)
        assertFalse(ended)
        advanceTimeBy(200)
        assertTrue(ended)
        advanceTimeBy(3_600_000)
        assertEquals(before, posts())
        assertTrue(left < clock.scheduler.currentTime)
    }

    @Test
    fun `an error at one message is said there, and the other chat goes on`() = test {
        says = { if (it.json?.contains("Bad") == true) Attempt.Answer(500, true, """{"error":{"code":"internal","message":"A sentence."}}""") else null }
        val model = start()
        model.write("Bad", ROOM)
        model.write("Good")
        asksOf(5_000)
        assertEquals(listOf("Good"), texts())
        val bad = model.inside.value.letters.single()
        assertEquals("A sentence.", (model.inside.value.held.getValue(bad.key) as Told.Refused).message)
        model.writing.takeBack(bad)
        asksOf(1_000)
        assertEquals("Bad", box(model).text.text.toString())
        assertTrue(model.inside.value.letters.isEmpty())
        model.leftScreen()
    }

    private companion object { val ROOM = ChatKey("r") }
}
