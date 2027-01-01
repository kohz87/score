package app.score.companion

import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import app.score.companion.core.Base64Url
import app.score.companion.core.api.TextPart
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Vault
import app.score.companion.core.keep.Way
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Outbox
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.Step
import app.score.companion.model.AppModel
import app.score.companion.model.CameFor
import app.score.companion.model.ChatKey
import app.score.companion.model.Doors
import app.score.companion.model.Looked
import app.score.companion.model.Phone
import app.score.companion.model.Reading
import app.score.companion.model.TellState
import app.score.companion.model.Telling
import java.io.File
import java.security.GeneralSecurityException
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Before

/** A Score that streams, and a phone that is linked with it, in made-up time. */
@OptIn(ExperimentalCoroutinesApi::class)
abstract class MadeUpLive {
    protected val clock = StandardTestDispatcher()

    @Before
    fun main() = Dispatchers.setMain(clock)

    @After
    fun noMain() = Dispatchers.resetMain()

    protected val key = Base64Url.of(ByteArray(32) { 7 })
    protected val folder = newFolder()
    /** What the Keystore does when it fails. */
    protected val sealer = Failing()
    protected class Failing : Sealer {
        var works = true
        override fun seal(plain: ByteArray) = if (works) plain else throw GeneralSecurityException("Not now")
        override fun open(sealed: ByteArray) = if (works) sealed else throw GeneralSecurityException("Not now")
    }

    /** One phone over several starts of the app. */
    protected inner class MadeUpPhone(private val readsLink: Boolean = false) : Phone {
        private var record: LinkRecord? = LinkRecord(key, listOf(Address("10.0.0.1", 1)), null)
        override val name = "My phone"
        override val timezone = "UTC"
        override val hasScreenLock = false
        override val lock = AppLock { 0 }
        override fun now(): Instant = Instant.EPOCH.plusMillis(clock.scheduler.currentTime)
        override val time = clock.scheduler.timeSource
        override val vault = Vault(File(folder, "files"))
        override val outbox = Outbox(SealedFile(File(folder, "outbox"), sealer, 1_000_000), vault, { clock.scheduler.currentTime }, clock)
        override val drafts = Drafts(SealedFile(File(folder, "notes"), sealer, 9_000_000), Vault(File(folder, "note-files")), clock)
        override fun link() = if (sealer.works || readsLink) record else throw CantRead()
        override fun keep(record: LinkRecord) { this.record = record }
        override fun identity(): PhoneIdentity = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
        override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = identity() to null
        /** What was signed, and what the person says to the question. */
        val signed = mutableListOf<Pair<String, ByteArray>>()
        val whys = mutableListOf<String>()
        var asks: suspend () -> Signed? = { null }
        override suspend fun approve(title: String, bytes: ByteArray, why: String): Signed = asks() ?: Signed.Good(byteArrayOf(1)).also { signed += title to bytes; whys += why }
        override var isMetered = false
        override val telling = MadeUpTelling()
        var looks: (ByteArray, Int) -> Looked = { _, _ -> Looked.Strange }
        override fun looksAt(file: ByteArray, build: Int) = looks(file, build)
        override fun forget() { record = null }
    }

    /** Keeps a ledger in memory, and what the model wished. */
    protected class MadeUpTelling : Telling {
        override val state = MutableStateFlow(TellState())
        override val cameFor = MutableStateFlow<CameFor?>(null)
        override fun arrived() { cameFor.value = null }
        override var isLooking = false
        var ledger = Ledger()
        val ways = mutableListOf<Way?>()
        val down = mutableListOf<String>()
        override fun follow(way: Way?) { ways += way }
        override fun look() = Unit
        override suspend fun step(go: (Ledger) -> Step) { go(ledger).let { ledger = it.ledger; down += it.over } }
        override suspend fun forget() { ledger = Ledger() }
    }

    protected var phone = MadeUpPhone()

    protected val asked = mutableListOf<Pair<Long, String>>()
    protected val sent = mutableListOf<String>()
    /** Before anything else; null: as it should be. */
    protected var says: suspend (Ask) -> Attempt? = { null }
    protected var words = "First."
    protected var isWriting = false
    protected var unread = 0
    protected val question = """{"kind":"question","id":"q","agentId":"lead","question":"Which?","chatId":"c","options":["A","B"],"many":false}"""
    protected var waits = listOf(question)
    protected var hasStream = true
    protected var isThere = true
    protected var seq = 7L
    protected var streams = 0
    protected var lines = Channel<String>(Channel.UNLIMITED)
    protected val silence = Attempt.Silence(Failure(Why.NO_ANSWER, "C"))
    protected fun ok(body: String) = Attempt.Answer(200, true, body)
    protected val at = "2026-12-25T18:40:00Z"
    protected val settings = """{"waits":true,"done":true,"messages":false,"hideDetails":true,"quiet":{"on":false,"from":"22:00","to":"07:00","timezone":"UTC"}}"""
    protected val id = "5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77"

    protected fun answer(ask: Ask): Attempt = when (val path = ask.path.removePrefix("/app/v1")) {
        "/hello" -> ok("""{"api":1,"update":null,"phone":{"id":"$id","name":"x","approves":true},"seq":$seq,"epoch":"e"}""")
        "/device" -> ok("""{"id":"$id","name":"x","linkedAt":"$at","approves":true,"settings":$settings}""")
        "/home" -> ok("""{"main":{"agentId":"lead","chatId":"c","topicId":"t"},"waiting":1,"working":0}""")
        "/chats" -> ok("""{"items":[{"id":"c","kind":"agent","name":"lead","agentId":"lead","members":[],"unread":$unread,"working":[],"archived":false},{"id":"r","kind":"room","name":"Room","agentId":null,"members":["lead"],"unread":0,"working":[],"archived":false}],"asOfSeq":$seq}""")
        "/waiting" -> ok("""{"items":[${waits.joinToString(",")}],"asOfSeq":$seq}""")
        "/screens" -> ok("""{"live":[],"rest":[]}""")
        else -> when {
            ask.method == "POST" && path.endsWith("/messages") -> { sent += ask.json!!; ok("""{"id":"new${sent.size}","again":false}""") }
            ask.method == "POST" && (path.endsWith("/stop") || path.endsWith("/add") || path.endsWith("/read") || path.contains("/questions/")) -> Attempt.Answer(204, false, "")
            path == "/files" -> ok("""{"id":"$id"}""")
            path.contains("/messages") -> ok("""{"items":[{"id":"m1","agentId":"lead","at":"$at","writing":$isWriting,"parts":[{"kind":"text","text":"$words"}]}],"before":null,"asOfSeq":$seq}""")
            else -> ok("""{"items":[]}""")
        }
    }

    protected val road = object : Road {
        override suspend fun ask(ask: Ask): Attempt {
            asked += clock.scheduler.currentTime to "${ask.method} ${ask.path.removePrefix("/app/v1")}"
            return if (isThere) says(ask) ?: answer(ask) else silence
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

    protected fun TestScope.start(): AppModel {
        fun door() = Door(listOf(Address("10.0.0.1", 1)), null, { road })
        return AppModel(phone, { _, _ -> Reading(Doors(door(), door(), door(), door()), phone::now) }, clock).also { models += it; it.cameToScreen(); runCurrent() }
    }

    protected fun event(name: String, data: String) {
        seq += 1
        listOf("id: $seq", "event: $name", "data: $data", "").forEach { lines.trySend(it) }
    }
    protected fun TestScope.asksOf(ms: Long): List<String> {
        val from = asked.size
        advanceTimeBy(ms)
        runCurrent()
        return asked.drop(from).map { it.second }
    }
    protected fun AppModel.words(key: ChatKey = MAIN) = inside.value.talks.getValue(key).items.joinToString("|") { m -> m.parts.joinToString("") { (it as TextPart).text } }
    protected val models = mutableListOf<AppModel>()
    protected fun test(block: suspend TestScope.() -> Unit) = runTest(clock) {
        // Or a failure would go on reading for ever in this made-up time.
        try { block() } finally { models.forEach(AppModel::leftScreen) }
    }

    protected suspend fun AppModel.write(text: String, key: ChatKey = MAIN) {
        writing.boxes.draft(key).text.setTextAndPlaceCursorAtEnd(text)
        writing.send(key, key == MAIN)
    }

    protected companion object {
        val MAIN = ChatKey("c", "t")
    }
}
