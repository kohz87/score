package app.score.companion

import app.score.companion.core.Base64Url
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Outbox
import app.score.companion.model.AppModel
import app.score.companion.model.Ended
import app.score.companion.model.LinkStep
import app.score.companion.model.Phone
import app.score.companion.model.Reading
import app.score.companion.model.Stage
import java.net.InetAddress
import java.net.ServerSocket
import java.io.File
import java.time.Instant
import kotlin.random.Random
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Things that happen while something else is on its way. */
@OptIn(ExperimentalCoroutinesApi::class)
class SwitchesTest {
    private val key = Base64Url.of(ByteArray(32) { 7 })
    private val own = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }

    @After
    fun noMain() = Dispatchers.resetMain()

    private inner class MadeUpPhone(var record: LinkRecord?, io: CoroutineDispatcher) : Phone {
        private val folder = newFolder()
        @Volatile var forgotten = 0
        override val name = "My phone"
        override val timezone = "UTC"
        override val hasScreenLock = false
        override val lock = AppLock { 0 }
        override fun now(): Instant = Instant.EPOCH
        override val vault = Vault(File(folder, "files"))
        override val outbox = Outbox(SealedFile(File(folder, "outbox"), NoSealer, 1_000_000), vault, { 0 }, io)
        override val drafts = Drafts(SealedFile(File(folder, "notes"), NoSealer, 9_000_000), Vault(File(folder, "note-files")), io)
        override fun link() = record
        override fun keep(record: LinkRecord) { this.record = record }
        override fun identity() = own
        override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = own to null
        override suspend fun approve(title: String, bytes: ByteArray, why: String): Signed = error("Not here")
        override fun forget() { forgotten += 1; record = null }
    }

    private fun settings(messages: Boolean) =
        """{"waits":true,"done":true,"messages":$messages,"hideDetails":true,"quiet":{"on":false,"from":"22:00","to":"07:00","timezone":"UTC"}}"""

    /** A switch moves when it is pressed and at no other time, however slow and mixed up the readings and the answers are. */
    @Test
    fun `readings and presses in any order never move a switch by themselves`() {
        for (seed in 1..300) {
            val random = Random(seed)
            val clock = StandardTestDispatcher()
            Dispatchers.setMain(clock)
            runTest(clock) {
                var atScore = false
                // Sometimes a whole reading fits into one press, sometimes the other way round.
                val (slowRead, slowPress) = random.nextLong(5, if (random.nextBoolean()) 20 else 400) to random.nextLong(5, 900)
                val road = object : Road {
                    override suspend fun ask(ask: Ask): Attempt {
                        val slow = if (ask.method == "GET") slowRead else slowPress
                        delay(random.nextLong(slow))
                        val body = when (ask.path.removePrefix("/app/v1")) {
                            "/hello" -> """{"api":1,"update":null,"phone":{"id":"5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77","name":"x","approves":true}}"""
                            "/device" -> """{"id":"5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77","name":"x","linkedAt":"2026-12-25T18:40:00Z","approves":true,"settings":${settings(atScore)}}"""
                            "/home" -> """{"main":null,"waiting":0,"working":0}"""
                            "/device/settings" -> ask.json!!.also { atScore = "\"messages\":true" in it }
                            else -> """{"items":[]}"""
                        }
                        delay(random.nextLong(slow))
                        return Attempt.Answer(200, true, body)
                    }
                    override fun close() = Unit
                }
                val phone = MadeUpPhone(LinkRecord(key, listOf(Address("10.0.0.1", 1)), null), clock)
                val model = AppModel(phone, { record, _ -> Reading(Door(record.home, record.outside, { road }), phone::now) }, clock)
                val shown = mutableListOf<Boolean>()
                val watch = launch(UnconfinedTestDispatcher(testScheduler)) {
                    model.inside.collect { one -> one.device?.settings?.messages?.let { if (shown.lastOrNull() != it) shown += it } }
                }
                try {
                    model.cameToScreen()
                    advanceTimeBy(10_000)
                    assertEquals(listOf(false), shown)
                    var presses = 0
                    repeat(12) {
                        if (random.nextBoolean()) model.again()
                        else { presses += 1; model.change { it: PhoneSettings -> it.copy(messages = !it.messages) } }
                        advanceTimeBy(random.nextLong(900))
                    }
                    advanceTimeBy(29_000)
                    assertEquals("seed $seed", (0..presses).map { it % 2 == 1 }, shown)
                    assertEquals("seed $seed", atScore, shown.last())
                } finally {
                    // Or a failure would go on reading for ever in this made-up time.
                    watch.cancel()
                    model.leftScreen()
                }
            }
        }
    }

    private fun ended(model: AppModel): Ended? = ((model.stage.value as? Stage.Linking)?.step as? LinkStep.Ready)?.trouble

    @Test
    fun `leaving the app ends linking and says so, Cancel says nothing, and both take the keys away`() {
        val clock = StandardTestDispatcher()
        Dispatchers.setMain(clock)
        // Takes the connection and says nothing.
        ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).use { silent ->
            runTest(clock) {
                val here = "127.0.0.1:${silent.localPort}"
                val code = """{"v":1,"key":"$key","secret":"$key","link":["$here"],"home":["$here"],"outside":null}"""
                for (stop in listOf<(AppModel) -> Unit>(AppModel::leftScreen, AppModel::cancelLinking)) {
                    val phone = MadeUpPhone(null, clock)
                    val model = AppModel(phone, io = clock)
                    model.cameToScreen()
                    runCurrent()
                    assertTrue(model.scanned(code))
                    runCurrent()
                    assertEquals(Stage.Linking(LinkStep.Reaching), model.stage.value)
                    stop(model)
                    val until = System.nanoTime() + 15_000_000_000
                    while (phone.forgotten == 0 && System.nanoTime() < until) { Thread.sleep(10); runCurrent() }
                    assertEquals(1, phone.forgotten)
                    assertEquals(stop == AppModel::leftScreen, ended(model)?.sentence?.contains("you left the app") == true)
                    assertEquals(stop == AppModel::leftScreen, ended(model) != null)
                }
            }
        }
    }
}
