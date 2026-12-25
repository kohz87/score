package app.score.companion

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import app.score.companion.core.Base64Url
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
import app.score.companion.core.api.Question
import app.score.companion.core.api.TextPart
import app.score.companion.core.talk.Outbox
import app.score.companion.model.AppModel
import app.score.companion.model.At
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Content
import app.score.companion.model.Doors
import app.score.companion.model.NoPicture
import app.score.companion.model.Phone
import app.score.companion.model.Picked
import app.score.companion.model.Reading
import app.score.companion.model.Shown
import java.io.File
import java.io.InputStream
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** What the app asks of Score, and when: by the stream, without it, and not at all once nobody looks. */
@OptIn(ExperimentalCoroutinesApi::class)
class LiveTest {
    private val clock = StandardTestDispatcher()

    @Before
    fun main() = Dispatchers.setMain(clock)

    @After
    fun noMain() = Dispatchers.resetMain()

    private val key = Base64Url.of(ByteArray(32) { 7 })
    private val folder = newFolder()
    private val phone = object : Phone {
        private var record: LinkRecord? = LinkRecord(key, listOf(Address("10.0.0.1", 1)), null)
        override val name = "My phone"
        override val timezone = "UTC"
        override val hasScreenLock = false
        override val lock = AppLock { 0 }
        override fun now(): Instant = Instant.EPOCH.plusMillis(clock.scheduler.currentTime)
        override val time = clock.scheduler.timeSource
        override val vault = Vault(File(folder, "files"))
        override val outbox = Outbox(SealedFile(File(folder, "outbox"), NoSealer, 1_000_000), vault, { clock.scheduler.currentTime }, clock)
        override fun link() = record
        override fun keep(record: LinkRecord) { this.record = record }
        override fun identity(): PhoneIdentity = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
        override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = identity() to null
        override fun forget() { record = null }
    }

    private val asked = mutableListOf<Pair<Long, String>>()
    private val sent = mutableListOf<String>()
    private var words = "First."
    private var isWriting = false
    private var unread = 0
    private var hasStream = true
    private var isThere = true
    private var seq = 7L
    private var streams = 0
    private var lines = Channel<String>(Channel.UNLIMITED)
    private val silence = Attempt.Silence(Failure(Why.NO_ANSWER, "C"))
    private fun ok(body: String) = Attempt.Answer(200, true, body)
    private val at = "2026-12-25T18:40:00Z"
    private val settings = """{"waits":true,"done":true,"messages":false,"hideDetails":true,"quiet":{"on":false,"from":"22:00","to":"07:00","timezone":"UTC"}}"""
    private val id = "5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77"

    private fun answer(ask: Ask): Attempt = when (val path = ask.path.removePrefix("/app/v1")) {
        "/hello" -> ok("""{"api":1,"update":null,"phone":{"id":"$id","name":"x","approves":true},"seq":$seq,"epoch":"e"}""")
        "/device" -> ok("""{"id":"$id","name":"x","linkedAt":"$at","approves":true,"settings":$settings}""")
        "/home" -> ok("""{"main":{"agentId":"lead","chatId":"c","topicId":"t"},"waiting":1,"working":0}""")
        "/chats" -> ok("""{"items":[{"id":"c","kind":"agent","name":"lead","agentId":"lead","members":[],"unread":$unread,"working":[],"archived":false},{"id":"r","kind":"room","name":"Room","agentId":null,"members":["lead"],"unread":0,"working":[],"archived":false}],"asOfSeq":$seq}""")
        "/waiting" -> ok("""{"items":[{"kind":"question","id":"q","agentId":"lead","question":"Which?","chatId":"c","options":["A","B"],"many":false}]}""")
        else -> when {
            ask.method == "POST" && path.endsWith("/messages") -> { sent += ask.json!!; ok("""{"id":"new${sent.size}","again":false}""") }
            ask.method == "POST" && (path.endsWith("/stop") || path.endsWith("/read") || path.contains("/questions/")) -> Attempt.Answer(204, false, "")
            path.contains("/messages") -> ok("""{"items":[{"id":"m1","agentId":"lead","at":"$at","writing":$isWriting,"parts":[{"kind":"text","text":"$words"}]}],"before":null,"asOfSeq":$seq}""")
            else -> ok("""{"items":[]}""")
        }
    }

    private val road = object : Road {
        override suspend fun ask(ask: Ask): Attempt {
            asked += clock.scheduler.currentTime to "${ask.method} ${ask.path.removePrefix("/app/v1")}"
            return if (isThere) answer(ask) else silence
        }

        override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt {
            streams += 1
            if (!hasStream || !isThere) return silence
            opened()
            listOf("event: hello", """data: {"epoch":"e","seq":$seq}""", "").forEach(hear)
            for (line in lines) hear(line)
            return Attempt.Answer(200, false, "")
        }

        override fun close() = Unit
    }

    private fun TestScope.start(): AppModel {
        fun door() = Door(listOf(Address("10.0.0.1", 1)), null, { road })
        return AppModel(phone, { _, _ -> Reading(Doors(door(), door(), door()), phone::now) }, clock).also { models += it; it.cameToScreen(); runCurrent() }
    }

    private fun event(name: String, data: String) {
        seq += 1
        listOf("id: $seq", "event: $name", "data: $data", "").forEach { lines.trySend(it) }
    }
    private fun TestScope.asksOf(ms: Long): List<String> {
        val from = asked.size
        advanceTimeBy(ms)
        runCurrent()
        return asked.drop(from).map { it.second }
    }
    private fun AppModel.words(key: ChatKey = MAIN) = inside.value.talks.getValue(key).items.joinToString("|") { m -> m.parts.joinToString("") { (it as TextPart).text } }
    private val models = mutableListOf<AppModel>()
    private fun test(block: suspend TestScope.() -> Unit) = runTest(clock) {
        // Or a failure would go on reading for ever in this made-up time.
        try { block() } finally { models.forEach(AppModel::leftScreen) }
    }

    @Test
    fun `while the stream is there nothing is read by the clock, and a change reads what it changed`() = test {
        val model = start()
        assertTrue(model.inside.value.connection is Connection.Here)
        assertEquals(emptyList<String>(), asksOf(3_600_000))
        assertEquals(1, streams)
        event("changed", """{"what":"waiting","id":null}""")
        assertEquals(setOf("GET /waiting", "GET /home"), asksOf(10_000).toSet())
        words = "Second."
        event("changed", """{"what":"chat","id":"c"}""")
        asksOf(10_000)
        assertEquals("Second.", model.words())
        // Tasks aren't on the screen of a room, so nobody reads them.
        model.show(Shown(At.CHATS, ChatKey("r")))
        asksOf(10_000)
        event("changed", """{"what":"task","id":"x"}""")
        assertEquals(listOf("GET /home"), asksOf(10_000))
        model.show(Shown(At.TASKS))
        assertTrue("GET /tasks" in asksOf(10_000))
        model.leftScreen()
    }

    @Test
    fun `an answer appears while it is written, without a question for each word`() = test {
        isWriting = true
        words = "The"
        val model = start()
        for (word in listOf(" index", " was", " slow.")) event("text", """{"chatId":"c","messageId":"m1","append":"$word"}""")
        assertEquals(emptyList<String>(), asksOf(1_000))
        assertEquals("The index was slow.", model.words())
        model.leftScreen()
    }

    @Test
    fun `many changes at once are read a few times, not each`() = test {
        val model = start()
        val from = asked.size
        repeat(300) { event("changed", """{"what":"chat","id":"c"}"""); advanceTimeBy(100) }
        // Half a minute, a second between two readings of the messages and three between those of the list.
        val all = asked.drop(from).map { it.second }
        assertTrue("$all", all.count { "/messages" in it } in 25..31)
        assertTrue("$all", all.count { it == "GET /chats" } in 8..11)
        model.leftScreen()
    }

    @Test
    fun `without a stream all is read every thirty seconds`() = test {
        hasStream = false
        val model = start()
        val asks = asksOf(300_000).count { it == "GET /home" }
        assertTrue("$asks", asks in 10..14)
        // It comes back by itself.
        hasStream = true
        asksOf(120_000)
        assertEquals(emptyList<String>(), asksOf(600_000))
        model.leftScreen()
    }

    @Test
    fun `off the screen nothing is asked and no stream is open`() = test {
        val model = start()
        model.leftScreen()
        val (asks, open) = asked.size to streams
        event("changed", """{"what":"waiting","id":null}""")
        advanceTimeBy(24 * 3_600_000L)
        assertEquals(asks to open, asked.size to streams)
        model.cameToScreen()
        runCurrent()
        assertEquals(open + 1, streams)
        model.leftScreen()
    }

    private suspend fun AppModel.write(text: String, key: ChatKey = MAIN) {
        writing.draft(key).text.setTextAndPlaceCursorAtEnd(text)
        writing.send(key, key == MAIN)
    }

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
        model.writing.draft(room).text.setTextAndPlaceCursorAtEnd("New")
        model.writing.takeBack(model.inside.value.letters.single())
        runCurrent()
        assertEquals("One\nNew", model.writing.draft(room).text.text.toString())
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
            model.writing.add(room, listOf(Picked("It", from)))
            runCurrent()
            assertTrue(model.inside.value.notice!!, says in model.inside.value.notice!!)
        }
        assertTrue(model.writing.draft(room).files.isEmpty())
        assertEquals(emptyList<String>(), File(folder, "files").list().orEmpty().toList())
        model.writing.add(room, List(12) { Picked("f$it") { Content("f$it.txt", false, "x".byteInputStream()) } })
        runCurrent()
        assertEquals(10, model.writing.draft(room).files.size)
        assertTrue(model.inside.value.notice!!.startsWith("One message takes 10 files"))
        model.leftScreen()
    }

    @Test
    fun `an answer to a question goes once, and the card goes with it`() = test {
        val model = start()
        val question = model.inside.value.waiting.single() as Question
        val from = asked.size
        repeat(2) { model.talking!!.answer(question, listOf("B")) }
        runCurrent()
        assertEquals(1, asked.drop(from).count { it.second == "POST /waiting/questions/q" })
        assertEquals("Answered.", model.inside.value.notice)
        model.leftScreen()
    }

    @Test
    fun `Score is told once that the newest was seen, and only when it counts it as new`() = test {
        val model = start()
        model.talking!!.seen("c", "m1")
        runCurrent()
        assertTrue(asked.none { it.second.endsWith("/read") })
        unread = 2
        event("changed", """{"what":"chats","id":null}""")
        asksOf(5_000)
        repeat(3) { model.talking!!.seen("c", "m1") }
        runCurrent()
        assertEquals(1, asked.count { it.second.endsWith("/read") })
        model.leftScreen()
    }

    @Test
    fun `unlinked, what waited is gone from the phone`() = test {
        val model = start()
        isThere = false
        model.writing.add(MAIN, listOf(Picked("f") { Content("f.txt", false, "secret".byteInputStream()) }))
        runCurrent()
        model.write("Secret")
        runCurrent()
        assertTrue(File(folder, "outbox").exists() && File(folder, "files").list()!!.isNotEmpty())
        model.unlink()
        asksOf(10_000)
        assertNull(phone.link())
        assertTrue(folder.walk().none(File::isFile))
        assertTrue(model.inside.value.letters.isEmpty())
        assertEquals("", model.writing.draft(MAIN).text.text.toString())
    }

    private companion object {
        val MAIN = ChatKey("c", "t")
    }
}
