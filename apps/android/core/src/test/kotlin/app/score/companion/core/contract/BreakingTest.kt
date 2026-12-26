package app.score.companion.core.contract

import app.score.companion.core.SoftSealer
import app.score.companion.core.api.Message
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.TextPart
import app.score.companion.core.goes
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Address
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.Mark
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.one
import app.score.companion.core.softIdentity
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.News
import app.score.companion.core.talk.Outbox
import app.score.companion.core.talk.Talk
import app.score.companion.core.talk.listen
import app.score.companion.core.talk.nextOf
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The app's own way of sending and listening against the real Score, over a wire that breaks at any byte. */
class BreakingTest {
    @get:Rule
    val temporary = TemporaryFolder()

    companion object {
        private const val SEED = 20261226
        private val started = lazy { RealScore() }
        private val score by started

        /** One phone for all of them. */
        private val linked by lazy {
            val identity = softIdentity()
            val code = (readLinkCode(score.tell("code").jsonObject["code"]!!.jsonPrimitive.content) as Scanned.Good).code
            val end = runBlocking { Linker(identity, "x", null, againMs = 50).link(code) { score.tell("confirm $it") } }
            check(end == null) { "$end" }
            identity to code
        }

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())
    private fun door(port: Int, readMs: Long = 8_000) = linked.let { (identity, code) ->
        Door(listOf(Address("127.0.0.1", port)), null, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, readMs, 0)) }, againMs = 1)
    }
    private val straight by lazy { linked.second.home.single().port }

    private class Said(val chat: String, val text: String, val files: Int)
    private fun said() = score.tell("said").jsonObject["said"]!!.jsonArray.map { it.jsonObject }
        .map { Said(it["chat"]!!.jsonPrimitive.content, it["text"]!!.jsonPrimitive.content, it["files"]!!.jsonPrimitive.content.toInt()) }

    private fun bytes(n: Int) = "File $n. ".repeat(8_000).encodeToByteArray()
    private fun rounds() = Integer.getInteger("score.rounds", 60)

    @Test
    fun `wherever the wire breaks and the app ends, each message is in Score once, in order, with its files`() = runBlocking {
        // Each thread has a seed of its own, and each connection too: shared, their turns would decide what is drawn.
        val random = Random(SEED)
        val connections = AtomicInteger()
        val room = score.tell("room start-page").jsonObject.let { it["id"] ?: it["room"]!!.jsonObject["id"] }!!.jsonPrimitive.content
        val own = ScoreApi(door(straight)).home().good().main!!
        Cutting(straight).use { wire ->
            val names = ConcurrentHashMap<String, String>()
            // Of all of them some have to break between Score's yes and the phone's hearing it: that is where a message could be made twice.
            var lostAnswers = 0
            /** As in the app: at the same time, each with a door of its own. */
            suspend fun bothWays(box: Outbox, arrived: (Letter, String) -> Unit) = coroutineScope {
                launch(Dispatchers.IO) { box.sending.bring(ScoreApi(door(wire.at))) }
                launch(Dispatchers.IO) { box.sending.send(ScoreApi(door(wire.at)), arrived = arrived) }
            }
            fun sends(box: Outbox) = runBlocking {
                bothWays(box) { one, id -> names[one.key] = id }
                val waiting = nextOf(box.letters.value) ?: return@runBlocking
                if (waiting.mayHaveArrived && said().any { it.text == waiting.text }) lostAnswers += 1
            }
            fun some(random: Random) = when (random.nextInt(8)) { 0 -> Long.MAX_VALUE; in 1..3 -> 1L + random.nextInt(4_000); 4, 5 -> 1L + random.nextInt(2_000); else -> 1L + random.nextInt(90_000) }
            // The handshake takes about a thousand bytes each way, the answer to a message some hundred.
            wire.budget = { Random(SEED + connections.incrementAndGet()).let { if (it.nextInt(2) == 0) Long.MAX_VALUE to 900L + it.nextInt(700) else some(it) to some(it) } }
            val vault = Vault(File(temporary.root, "files"))
            val sealer = SoftSealer(Random(SEED - 1))
            fun starts() = runBlocking { Outbox(SealedFile(File(temporary.root, "outbox"), sealer, 1_000_000), vault, System::currentTimeMillis, Dispatchers.IO).also { it.open() } }
            var outbox = starts()
            val written = mutableListOf<Letter>()
            suspend fun allGone() {
                var tries = 0
                while (outbox.letters.value.isNotEmpty()) {
                    check(tries++ < 1_000) { "It never ends: ${outbox.letters.value.map { it.refused }}" }
                    delay(50)
                    sends(outbox)
                }
            }
            var n = 0
            // How the threads take turns decides how many answers are lost, so it goes on until there were enough.
            while (n < rounds() || lostAnswers < 3 && n < rounds() + 500) {
                val files = if (n % 4 != 0) emptyList() else listOf(bytes(n)).map {
                    val id = UUID.randomUUID().toString()
                    Enclosed(id, "a$n.txt", "text/plain", it.size.toLong(), false, vault.put(id, it.inputStream(), 100_000).key)
                }
                val chat = random.one(listOf(own.chatId to own.topicId, room to null))
                val letter = Letter(UUID.randomUUID().toString(), chat.first, "round $n", System.currentTimeMillis(), chat.second, home = chat.second != null, files = files)
                outbox.add(letter)
                written += letter
                // The app may end at any moment too: then nothing is left but what lies on the phone.
                if (random.nextInt(3) == 0) {
                    val sending = launch(Dispatchers.IO) { bothWays(outbox) { one, id -> names[one.key] = id } }
                    delay(random.nextLong(60))
                    sending.cancel()
                    sending.join()
                    outbox = starts()
                }
                if (random.nextBoolean()) sends(outbox)
                n += 1
                if (n >= rounds()) allGone()
            }
            assertTrue("$lostAnswers", lostAnswers >= 3)
            assertTrue("${wire.cuts}", wire.cuts.get() > rounds() / 2)
            val there = said().filter { it.text.startsWith("round ") }
            for (chat in listOf(own.chatId, room)) assertEquals(written.filter { it.chatId == chat }.map { it.text }, there.filter { it.chat == chat }.map { it.text })
            for (letter in written) assertEquals(letter.files.size, there.single { it.text == letter.text }.files)
            // The file is the file: read back over the same API.
            val last = written.last { it.files.isNotEmpty() }
            val api = ScoreApi(door(straight))
            val nth = last.text.substringAfter(' ').toInt()
            assertArrayEquals(bytes(nth), api.file(last.chatId, names.getValue(last.key), 0).good())
        }
    }

    private fun textOf(message: Message) = message.parts.filterIsInstance<TextPart>().joinToString("|") { it.text }

    @Test
    fun `however often the stream breaks, a reply grows word by word, and in the end it is what Score has`() = runBlocking {
        val connections = AtomicInteger()
        val api = ScoreApi(door(straight))
        val main = api.home().good().main!!
        Cutting(straight).use { wire ->
            // What waits comes in one piece of up to 16 KB, which can only be read whole, so some have to be larger than that. The slow reply at the end comes in small ones.
            wire.budget = { Random(SEED + connections.incrementAndGet()).let { Long.MAX_VALUE to 1_200L + it.nextInt(if (it.nextInt(5) > 0) 1_500 else 30_000) } }
            var talk = Talk()
            var mark: Mark? = null
            var pieces = 0
            /** Everything that stood on the screen at some moment. */
            val shown = mutableSetOf<Pair<String, String>>()
            suspend fun read() { talk = talk.newest(api.messages(main.chatId, null, 50).good()) }
            val listening = launch(Dispatchers.IO) {
                val door = door(wire.at, 60_000)
                while (true) {
                    door.listen(mark, {}) { news, at ->
                        for (one in news) when (one) {
                            News.Anew -> read()
                            is News.Piece -> if (one.written.chatId == main.chatId) {
                                pieces += 1
                                val (now, isKnown) = talk.written(one.seq, one.written)
                                talk = now
                                if (!isKnown) read()
                            }
                            is News.Moved -> if (one.id == main.chatId) read()
                            is News.Told, is News.Stands -> Unit
                        }
                        for (one in talk.items) shown += one.id to textOf(one)
                        // Only now it is taken in.
                        mark = at
                    }
                    delay(50)
                }
            }
            val outbox = Outbox(SealedFile(File(temporary.root, "outbox"), SoftSealer(Random(SEED)), 1_000_000), Vault(File(temporary.root, "files")), System::currentTimeMillis, Dispatchers.IO).also { it.open() }
            repeat(25) {
                outbox.add(Letter(UUID.randomUUID().toString(), main.chatId, if (it == 24) "Slowly [fake:slow]" else "Tell me $it", System.currentTimeMillis(), main.topicId))
                outbox.goes(api)
                delay(150)
            }
            var asked = 0
            while (true) {
                val answer = score.tell("calm").jsonObject
                if (answer["calm"]!!.jsonPrimitive.content == "true") break
                check(asked++ < 800) { "$answer" }
                delay(50)
            }
            val real = api.messages(main.chatId, null, 50).good().items.reversed().map { "${it.id} ${it.writing} ${textOf(it)}" }
            fun now() = talk.items.takeLast(real.size).map { "${it.id} ${it.writing} ${textOf(it)}" }
            var waited = 0
            while (now() != real && waited++ < 400) delay(50)
            listening.cancel()
            assertEquals(real.joinToString("\n"), now().joinToString("\n"))
            val texts = api.messages(main.chatId, null, 50).good().items.associate { it.id to textOf(it) }
            for ((id, text) in shown) texts[id]?.let { assertTrue("$text of $it", it.startsWith(text)) }
            assertTrue("$pieces pieces, ${wire.cuts} cuts", pieces > 20 && wire.cuts.get() > 5)
        }
    }
}
