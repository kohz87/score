package app.score.companion

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.task.Begins
import app.score.companion.core.task.TaskForm
import app.score.companion.model.AppModel
import app.score.companion.model.Content
import app.score.companion.model.Handed
import app.score.companion.model.Picked
import app.score.companion.model.take
import java.io.File
import java.time.ZoneId
import kotlin.random.Random
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** From another app to the person's press, over the whole model. */
@OptIn(ExperimentalCoroutinesApi::class)
class SharingTest : MadeUpLive() {
    private val home = ShareTo("c", "t", true)
    private val room = ShareTo("r")
    private fun part(of: String, name: String) = Regex("\"$name\":\"([^\"]*)\"").find(of)?.groupValues?.get(1)
    private fun file(name: String) = Picked(name) { Content(name, false, name.byteInputStream()) }
    private suspend fun hand(vararg texts: String, files: List<Picked> = emptyList()) = phone.take(Handed(texts = texts.toList(), files = files))
    private val AppModel.sharing get() = writing.sharing
    private fun AppModel.press(to: ShareTo = home) = sharing.send(checkNotNull(inside.value.share), to, "lead")

    @Test
    fun `it stands there and goes nowhere until the press, then once, with the person's words beside those of others`() = test {
        val model = start()
        assertNull(hand("Buy now"))
        asksOf(120_000)
        assertEquals("Buy now", model.inside.value.share?.text)
        assertTrue(sent.isEmpty())
        model.sharing.box.words.setTextAndPlaceCursorAtEnd("Is this good?")
        val shown = checkNotNull(model.inside.value.share)
        model.press()
        // A second finger.
        model.sharing.send(shown, room, "Room")
        asksOf(20_000)
        val one = sent.single()
        assertEquals(listOf("Is this good?", shown.id), listOf(part(one, "text"), part(one, "key")))
        assertTrue(one, """"shared":{"text":"Buy now"}""" in one && """"home":true""" in one)
        assertEquals(shown.id, model.inside.value.sharedTo?.key)
        assertNull(model.inside.value.share)
    }

    @Test
    fun `without Score it waits over another start of the app, and goes once when Score is there`() = test {
        isThere = false
        val model = start()
        assertNull(hand("Page", files = listOf(file("a.txt"), file("b.txt"))))
        runCurrent()
        model.press(room)
        asksOf(30_000)
        model.leftScreen()
        advanceTimeBy(20_000)
        phone = MadeUpPhone()
        val next = start()
        assertEquals(listOf("a.txt", "b.txt"), next.inside.value.letters.single().files.map { it.name })
        isThere = true
        asksOf(90_000)
        assertEquals("Look at this.", part(sent.single(), "text"))
        assertEquals(0, File(folder, "files").list()!!.size)
    }

    @Test
    fun `closed without Send it is gone, with its files, and doesn't come again`() = test {
        val model = start()
        hand("x", files = listOf(file("a.txt")))
        runCurrent()
        model.sharing.drop(checkNotNull(model.inside.value.share))
        runCurrent()
        assertEquals("Not sent.", model.inside.value.notice)
        model.leftScreen()
        advanceTimeBy(20_000)
        phone = MadeUpPhone()
        val next = start()
        assertNull(next.inside.value.share)
        assertEquals(0, File(folder, "files").list()!!.size)
        asksOf(60_000)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun `the words and the choice outlive the app, and a new thing begins with neither`() = test {
        val model = start()
        hand("one")
        runCurrent()
        model.sharing.box.words.setTextAndPlaceCursorAtEnd("half a sen")
        model.sharing.box.to = room
        model.leftScreen()
        advanceTimeBy(20_000)
        phone = MadeUpPhone()
        val next = start()
        assertEquals("half a sen" to room, next.sharing.box.run { words.text.toString() to to })
        val old = checkNotNull(next.inside.value.share)
        hand("two")
        runCurrent()
        assertEquals("" to null, next.sharing.box.run { words.text.toString() to to })
        assertEquals("What you shared before this wasn’t sent.", next.inside.value.notice)
        // The finger was on its way to the first one.
        next.sharing.send(old, home, "lead")
        asksOf(20_000)
        assertTrue(sent.isEmpty())
        assertEquals("two" to null, next.inside.value.run { share?.text to sharedTo })
    }

    @Test
    fun `as a task it stands on its page, begins only by the person, and needs somebody who does it`() = test {
        val model = start()
        val tasks = model.writing.tasks
        tasks.box.put(TaskForm("Mine"))
        hand("Do this at once")
        runCurrent()
        model.sharing.box.words.setTextAndPlaceCursorAtEnd("Read it")
        var went = 0
        model.sharing.toTask(checkNotNull(model.inside.value.share)) { went += 1 }
        runCurrent()
        assertEquals(0, went)
        assertEquals("Mine", tasks.box.title.text.toString())
        tasks.box.clear()
        model.sharing.toTask(checkNotNull(model.inside.value.share)) { went += 1 }
        runCurrent()
        assertEquals(listOf(1, "Read it", "Do this at once", null), listOf(went, tasks.box.title.text.toString(), tasks.box.form.shared, model.inside.value.share))
        // Whatever the page says.
        tasks.box.form = tasks.box.form.copy(begins = tasks.box.form.begins.copy(begins = Begins.NOW), agentId = "")
        assertEquals(false, tasks.create(ZoneId.of("UTC")))
        runCurrent()
        assertEquals("Choose who does it.", model.inside.value.notice)
        asksOf(10_000)
        assertTrue(asked.none { it.second == "POST /tasks" })
    }

    @Test
    fun `unlinked, nothing of it is left for whoever links the phone next`() = test {
        val model = start()
        hand("secret", files = listOf(file("a.txt")))
        runCurrent()
        model.unlink()
        asksOf(10_000)
        assertNull(model.inside.value.share)
        assertTrue(folder.walk().none(File::isFile))
        assertEquals(app.score.companion.model.NOT_LINKED, hand("again"))
        assertTrue(folder.walk().none(File::isFile))
    }

    @Test
    fun `whatever comes and wherever it breaks, each thing is sent as it stood there, by the person's press alone`() = repeat(60) { round ->
        val random = Random(20261226L + round)
        folder.listFiles()?.forEach { it.deleteRecursively() }
        phone = MadeUpPhone()
        sent.clear()
        isThere = true
        lines = kotlinx.coroutines.channels.Channel(kotlinx.coroutines.channels.Channel.UNLIMITED)
        test {
            says = { ask -> if (ask.path.endsWith("/messages") && ask.method == "POST" && random.nextInt(3) == 0) { if (random.nextBoolean()) answer(ask); silence } else null }
            var model = start()
            val pressed = mutableMapOf<String, String>()
            repeat(25) { n ->
                when (random.nextInt(8)) {
                    0, 1, 2 -> hand("thing $n")
                    3, 4 -> model.inside.value.share?.let { pressed[it.id] = it.text; model.press(if (random.nextBoolean()) home else room) }
                    5 -> model.inside.value.share?.let { model.sharing.drop(it) }
                    6 -> isThere = random.nextBoolean()
                    else -> {
                        model.leftScreen()
                        advanceTimeBy(20_000)
                        phone = MadeUpPhone()
                        model = start()
                    }
                }
                advanceTimeBy(random.nextLong(3_000))
                runCurrent()
            }
            isThere = true
            says = { null }
            advanceTimeBy(400_000)
            val byKey = sent.groupBy { part(it, "key")!! }
            assertEquals("Round $round", pressed.keys, byKey.keys)
            for ((key, all) in byKey) assertEquals("Round $round", 1, all.distinct().size).also { assertEquals(pressed[key], part(all[0].substringAfter("\"shared\""), "text")) }
        }
    }
}
