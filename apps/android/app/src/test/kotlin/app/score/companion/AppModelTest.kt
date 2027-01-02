package app.score.companion

import app.score.companion.core.Base64Url
import app.score.companion.core.drawn.Inks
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
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Outbox
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.model.AppModel
import app.score.companion.model.Connection
import app.score.companion.model.Face
import app.score.companion.model.LinkStep
import app.score.companion.model.Phone
import app.score.companion.model.Reading
import app.score.companion.model.Stage
import java.io.File
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class AppModelTest {
    private val clock = StandardTestDispatcher()
    private val key = Base64Url.of(ByteArray(32) { 7 })

    @Before
    fun main() = Dispatchers.setMain(clock)

    @After
    fun noMain() = Dispatchers.resetMain()

    private inner class MadeUpPhone(var record: LinkRecord?) : Phone {
        private val folder = newFolder()
        var forgotten = 0
        var ms = 0L
        override val name = "My phone"
        override val timezone = "Europe/Berlin"
        override var hasScreenLock = true
        override val lock = AppLock { ms }
        override fun now(): Instant = Instant.EPOCH.plusMillis(clock.scheduler.currentTime)
        override val time = clock.scheduler.timeSource
        override val vault = Vault(File(folder, "files"))
        override val outbox = Outbox(SealedFile(File(folder, "outbox"), NoSealer, 1_000_000), vault, { clock.scheduler.currentTime }, clock)
        override val drafts = Drafts(SealedFile(File(folder, "notes"), NoSealer, 9_000_000), Vault(File(folder, "note-files")), clock)
        override fun link() = record
        override fun keep(record: LinkRecord) { this.record = record }
        override fun identity(): PhoneIdentity = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
        override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = identity() to null
        override suspend fun approve(title: String, bytes: ByteArray, why: String): Signed = error("Not here")
        override fun forget() { forgotten += 1; record = null }
    }

    private val at = "2026-12-25T18:40:00Z"
    private var hidden = true
    private fun settings(messages: Boolean) =
        """{"waits":true,"done":true,"messages":$messages,"hideDetails":$hidden,"quiet":{"on":false,"from":"22:00","to":"07:00","timezone":"UTC"}}"""
    private val id = "5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77"
    private val asked = mutableListOf<Pair<Long, String>>()

    private fun good(ask: Ask): Attempt = ok(
        when (ask.path.removePrefix("/app/v1")) {
            "/hello" -> """{"api":1,"update":null,"phone":{"id":"$id","name":"x","approves":true}}"""
            "/device" -> """{"id":"$id","name":"x","linkedAt":"$at","approves":true,"settings":${settings(false)}}"""
            "/home" -> """{"main":null,"waiting":2,"working":0}"""
            "/device/settings" -> ask.json!!
            else -> """{"items":[]}"""
        },
    )
    private fun ok(body: String) = Attempt.Answer(200, true, body)
    private fun error(status: Int, code: String) = Attempt.Answer(status, true, """{"error":{"code":"$code","message":"A sentence."}}""")

    private val nobody = Attempt.Silence(Failure(Why.NO_ANSWER, "C"))

    /** What Score answers from now on. */
    private var score: (Ask) -> Attempt = ::good

    private fun TestScope.start(phone: MadeUpPhone, isOpen: Boolean = true): AppModel {
        val road = object : Road {
            override suspend fun ask(ask: Ask): Attempt = score(ask).also { asked += clock.scheduler.currentTime to "${ask.method} ${ask.path}" }
            override fun close() = Unit
        }
        val model = AppModel(phone, { record, _ -> Reading(Door(record.home, record.outside, { road }), phone::now) }, clock)
        model.cameToScreen()
        runCurrent()
        if (isOpen) model.unlocked().also { runCurrent() }
        return model
    }

    private fun linked() = MadeUpPhone(LinkRecord(key, listOf(Address("10.0.0.1", 1)), null))
    private fun test(block: suspend TestScope.() -> Unit) = runTest(clock) { block() }

    @Test
    fun `a phone without a link begins with the code, a linked one asks who holds it before it reads anything`() = test {
        assertEquals(Stage.Linking(LinkStep.Ready()), start(MadeUpPhone(null), isOpen = false).stage.value)
        val model = start(linked(), isOpen = false)
        assertEquals(Stage.Locked, model.stage.value)
        assertTrue(asked.isEmpty())
        model.unlocked()
        runCurrent()
        assertEquals(Stage.Inside, model.stage.value)
        assertEquals(2, model.inside.value.home?.waiting)
        assertTrue(model.inside.value.connection is Connection.Here)
        model.leftScreen()
    }

    @Test
    fun `locked again after five minutes away, and in the pocket nothing is asked`() = test {
        val phone = linked()
        val model = start(phone)
        model.leftScreen()
        val before = asked.size
        advanceTimeBy(3_600_000)
        assertEquals(before, asked.size)
        phone.ms += 299_999
        model.cameToScreen()
        runCurrent()
        assertEquals(Stage.Inside, model.stage.value)
        model.leftScreen()
        phone.ms += 300_000
        model.cameToScreen()
        runCurrent()
        assertEquals(Stage.Locked, model.stage.value)
        model.leftScreen()
    }

    @Test
    fun `not reached - tries again after 1, 2, 4 seconds, and keeps what it had`() = test {
        val model = start(linked())
        score = { nobody }
        val from = clock.scheduler.currentTime
        advanceTimeBy(30_001 + 7_000)
        val times = asked.filter { it.first > from }.map { it.first - from }
        // The first try finds the connection gone and looks everywhere once more, so it stands there twice.
        assertEquals(listOf(30_000L, 31_000L, 33_000L, 37_000L), times.distinct())
        assertTrue(model.inside.value.connection is Connection.NotReached)
        assertEquals(2, model.inside.value.home?.waiting)
        score = ::good
        model.again()
        runCurrent()
        assertTrue(model.inside.value.connection is Connection.Here)
        model.leftScreen()
    }

    @Test
    fun `shut out deletes nothing, but Score's own word does`() = test {
        val phone = linked()
        score = { Attempt.ShutOut }
        val model = start(phone)
        advanceTimeBy(1_001)
        assertEquals(Connection.ShutOut, model.inside.value.connection)
        assertEquals(0, phone.forgotten)
        assertNotNull(phone.record)
        score = { error(401, "not_linked") }
        model.again()
        runCurrent()
        assertEquals(Stage.Removed, model.stage.value)
        assertNull(phone.record)
        assertNull(model.inside.value.home)
        val before = asked.size
        advanceTimeBy(600_000)
        assertEquals(before, asked.size)
        model.linkAgain()
        runCurrent()
        assertEquals(Stage.Linking(LinkStep.Ready()), model.stage.value)
    }

    @Test
    fun `an app that is too old says so and goes on after the update`() = test {
        score = { ok("""{"api":1,"update":"Update the app.","phone":{"id":"$id","name":"x","approves":true}}""") }
        val model = start(linked())
        assertEquals(Stage.TooOld("Update the app."), model.stage.value)
        score = ::good
        // "Try again"
        model.again()
        runCurrent()
        assertEquals(Stage.Inside, model.stage.value)
        model.leftScreen()
    }

    @Test
    fun `one list that Score refuses doesn't hide the others`() = test {
        score = { if (it.path.endsWith("/agents")) error(500, "internal") else good(it) }
        val model = start(linked())
        assertEquals(Connection.Trouble("A sentence."), model.inside.value.connection)
        assertEquals(2, model.inside.value.home?.waiting)
        model.leftScreen()
    }

    @Test
    fun `a change is shown, sent with the phone's time zone, and put back when it isn't taken`() = test {
        val phone = linked()
        val model = start(phone)
        assertTrue(model.hidesDetails.value)
        model.change { it.copy(hideDetails = false) }
        runCurrent()
        assertEquals("Europe/Berlin", model.inside.value.device?.settings?.quiet?.timezone)
        assertFalse(model.hidesDetails.value)
        assertFalse(phone.record!!.hideDetails)
        score = { error(500, "internal") }
        model.change { it.copy(messages = true) }
        runCurrent()
        assertFalse(model.inside.value.device!!.settings.messages)
        assertEquals("A sentence.", model.inside.value.notice)
        advanceTimeBy(6_001)
        assertNull(model.inside.value.notice)
        model.lockAfter(30)
        runCurrent()
        assertEquals(30, phone.record!!.lockAfterMinutes)
        model.leftScreen()
    }

    /** Whatever the screen still holds: a page that runs in the pocket could do what it likes there. */
    @Test
    fun `what is drawn rests while nobody looks, and is gone after unlinking`() = test {
        val model = start(linked())
        model.drawings.enter(1, Drawn(DrawnKind.PAGE, "Page", "<html>"), Inks(true, "#000000"))
        runCurrent()
        assertTrue(model.drawings.face(1) is Face.Draws)
        model.leftScreen()
        assertEquals(Face.Waits, model.drawings.face(1))
        model.cameToScreen()
        runCurrent()
        assertTrue(model.drawings.face(1) is Face.Draws)
        score = { Attempt.Answer(204, false, "") }
        model.unlink()
        runCurrent()
        assertEquals(Face.Waits, model.drawings.face(1))
        model.leftScreen()
    }

    @Test
    fun `unlinked, the phone keeps nothing, whether Score heard it or not`() = test {
        for (isThere in listOf(true, false)) {
            score = ::good
            val phone = linked()
            val model = start(phone)
            score = { if (isThere) Attempt.Answer(204, false, "") else nobody }
            model.unlink()
            runCurrent()
            assertEquals("DELETE /app/v1/device", asked.last().second)
            assertNull(phone.record)
            val trouble = ((model.stage.value as Stage.Linking).step as LinkStep.Ready).trouble
            assertEquals(isThere, trouble == null)
            assertTrue(model.hidesDetails.value)
        }
    }

    @Test
    fun `other codes are passed over, a newer one is named, and a link that fails leaves no keys`() = test {
        val phone = MadeUpPhone(null)
        val model = start(phone, isOpen = false)
        assertFalse(model.scanned("https://example.org"))
        assertTrue(model.scanned("""{"v":2,"key":"x"}"""))
        assertTrue(((model.stage.value as Stage.Linking).step as LinkStep.Ready).trouble!!.sentence.contains("newer"))
        assertEquals(0, phone.forgotten)
        // Port 1 of this computer: nobody is there.
        assertTrue(model.scanned("""{"v":1,"key":"$key","secret":"$key","link":["127.0.0.1:1"],"home":["127.0.0.1:1"],"outside":null}"""))
        runCurrent()
        assertEquals(Stage.Linking(LinkStep.Reaching), model.stage.value)
        // The socket works on a thread of its own.
        val until = System.nanoTime() + 5_000_000_000
        while (phone.forgotten == 0 && System.nanoTime() < until) { Thread.sleep(10); runCurrent() }
        assertEquals(1, phone.forgotten)
        assertTrue(((model.stage.value as Stage.Linking).step as LinkStep.Ready).trouble!!.details!!.startsWith("N2-C"))
    }
}
