package app.score.companion

import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.Context
import android.content.Intent
import android.os.Looper
import app.score.companion.core.api.About
import app.score.companion.core.api.Notice
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.LedgerStore
import app.score.companion.core.told.Ring
import app.score.companion.model.Doors
import app.score.companion.told.AndroidShade
import app.score.companion.told.Carried
import app.score.companion.told.PhoneTelling
import app.score.companion.told.Press
import app.score.companion.told.SOMETHING_WAITS
import app.score.companion.told.StayService
import app.score.companion.told.wordsOf
import kotlinx.coroutines.runBlocking
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What stands in the drawer of notifications, and what its buttons do. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class ToldTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private val keyguard get() = shadowOf(context.getSystemService(KeyguardManager::class.java))

    private fun ring(id: String = "approval:a", kind: String = "waits", what: String = "approval", text: String? = "git push origin", isQuiet: Boolean = false, answers: List<String> = emptyList(), cut: Boolean = false) =
        Ring(id, About(what, id.substringAfter(':')), kind, Notice(id, kind, "builder asks for your OK", text, About(what, id.substringAfter(':')), isQuiet, answers, cut), isQuiet)
    private fun shade() = AndroidShade(context).apply { isWatched = true }
    private fun there(id: String): Notification? = manager.activeNotifications.find { it.tag == id }?.notification
    private val Notification.title get() = extras.getCharSequence(Notification.EXTRA_TITLE).toString()
    private val Notification.text get() = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
    private val Notification.buttons get() = actions.orEmpty().map { it.title.toString() }

    /** What changes in the drawer changes one by one. */
    private fun pass() = shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(5))

    @Before
    fun unlocked() { keyguard.setIsDeviceLocked(false) }

    @Test
    fun `hidden details say that something waits and nothing more, for every kind, locked or not`() {
        for (kind in listOf("waits", "done", "message", "told")) for (isOpen in listOf(true, false)) wordsOf(ring(kind = kind, text = null, answers = listOf("Yes")), isOpen).run {
            assertEquals(SOMETHING_WAITS, title)
            assertNull(text)
            assertEquals(emptyList<Press>(), presses)
        }
    }

    @Test
    fun `on a locked phone there are no words of others and no buttons`() {
        for (what in listOf("approval", "question", "chat")) wordsOf(ring(what = what, answers = listOf("Yes")), false).run {
            assertNull(text)
            assertEquals(emptyList<Press>(), presses)
        }
    }

    @Test
    fun `a yes is never given by a notification`() {
        assertEquals(listOf(Press.Refuse, Press.Look), wordsOf(ring(), true).presses)
        assertEquals(listOf("The mountain", "The harbour"), wordsOf(ring("question:q", what = "question", answers = listOf("The mountain", "The harbour")), true).presses.map { it.label })
        shade().show(listOf(ring()))
        val note = there("approval:a")!!
        assertEquals(listOf("Refuse", "Look and approve"), note.buttons)
        assertTrue(note.actions[1].actionIntent.isActivity)
        assertTrue(note.actions[0].actionIntent.isBroadcast)
        assertTrue(note.actions.all { it.isAuthenticationRequired && it.actionIntent.isImmutable })
        // Android's own rule for a locked phone, besides ours.
        assertEquals(Notification.VISIBILITY_PRIVATE, note.visibility)
        assertNull(note.publicVersion.text)
    }

    @Test
    fun `of what was cut nothing is answered there, only opened and read`() {
        val yesNo = listOf("Yes", "No")
        val asked = "Shall I tidy the folder of the old customer? " + "It has many files. ".repeat(6) + "…"
        fun presses(ring: Ring) = wordsOf(ring, true).presses.map { it.label }
        assertEquals(listOf("Open to read it all"), presses(ring("question:q", what = "question", text = asked, answers = yesNo, cut = true)))
        assertEquals(listOf("Open to read it all"), presses(ring(text = "git push origin …", cut = true)))
        // Also when it is the phone that leaves something out: too long for it, a hidden sign, or an answer that it can't show or has no room for.
        val end = " This also deletes the contract for good."
        for (text in listOf("x".repeat(400) + end, "Delete\u202E it?")) assertEquals(text, listOf("Open to read it all"), presses(ring("question:q", what = "question", text = text, answers = yesNo)))
        for (answers in listOf(listOf("Yes", "N\u200Bo"), listOf("1", "2", "3", "4"))) assertEquals(listOf("Open to read it all"), presses(ring("question:q", what = "question", answers = answers)))
        assertEquals(yesNo, presses(ring("question:q", what = "question", answers = yesNo)))
        // What nobody answers there has no button for it.
        assertEquals(emptyList<String>(), presses(ring("done:x", "done", "task", cut = true)))
        shade().show(listOf(ring("question:q", what = "question", text = asked, answers = yesNo, cut = true)))
        there("question:q")!!.actions.single().run { assertTrue(actionIntent.isActivity && isAuthenticationRequired) }
    }

    @Test
    fun `locking takes the words away and unlocking brings them back`() {
        val shade = shade()
        shade.show(listOf(ring()))
        assertEquals("git push origin", there("approval:a")!!.text)
        keyguard.setIsDeviceLocked(true)
        shade.dress(false)
        // At once it is gone with its words, and a moment later it stands there without them.
        assertNull(there("approval:a"))
        pass()
        assertNull(there("approval:a")!!.text)
        assertEquals(emptyList<String>(), there("approval:a")!!.buttons)
        keyguard.setIsDeviceLocked(false)
        shade.dress(true)
        pass()
        assertEquals("git push origin", there("approval:a")!!.text)
        keyguard.setIsDeviceLocked(true)
        shade.show(listOf(ring("approval:b")))
        assertNull(there("approval:b")!!.text)
        // Wiped away by the person, it doesn't come back with the next unlocking.
        manager.cancel("approval:a", 1)
        shade.dress(true)
        pass()
        assertNull(there("approval:a"))
    }

    @Test
    fun `where nobody hears that the phone is locked there are no words at all`() {
        AndroidShade(context).show(listOf(ring()))
        assertNull(there("approval:a")!!.text)
    }

    @Test
    fun `after Android ended the app its words don't stay in the drawer`() {
        shade().show(listOf(ring()))
        assertNotNull(there("approval:a")!!.text)
        AndroidShade(context)
        assertNull(there("approval:a"))
        pass()
        there("approval:a")!!.run {
            assertNull(text)
            assertEquals(emptyList<String>(), buttons)
            assertEquals("builder asks for your OK", title)
        }
    }

    @Test
    fun `what comes together makes one sound, and quiet hours and looking at Score none`() {
        fun Notification.isSilent() = group != null && groupAlertBehavior == Notification.GROUP_ALERT_SUMMARY || channelId == "QUIET"
        val shade = shade()
        shade.show(listOf(ring("approval:a"), ring("approval:b"), ring("approval:c")))
        assertEquals(listOf(false, true, true), listOf("a", "b", "c").map { there("approval:$it")!!.isSilent() })
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofSeconds(10))
        shade.show(listOf(ring("approval:q", isQuiet = true)))
        assertEquals("QUIET", there("approval:q")!!.channelId)
        shade.isLooking = true
        shade.show(listOf(ring("approval:l"), ring("done:x", "done", "task")))
        assertTrue(there("approval:l")!!.isSilent())
        assertNull(there("done:x"))
        shade.takeDown(listOf("approval:l"))
        assertNull(there("approval:l"))
    }

    // The buttons

    private val asked = mutableListOf<String>()
    private var says: Attempt = Attempt.Answer(202, true, """{"state":"refused"}""")
    private fun telling(ledger: Ledger = Ledger()): PhoneTelling {
        val road = object : Road {
            override suspend fun ask(ask: Ask): Attempt { asked += "${ask.path.removePrefix("/app/v1")} ${ask.json}"; return says }
            override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt = says
            override fun close() = Unit
        }
        val door = { Door(listOf(Address("10.0.0.1", 1)), null, { road }) }
        val own = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
        val record = LinkRecord(app.score.companion.core.Base64Url.of(ByteArray(32)), listOf(Address("10.0.0.1", 1)), null, way = Way.AT_ONCE)
        val store = object : LedgerStore { var kept = ledger; override fun read() = kept; override fun write(ledger: Ledger) { kept = ledger } }
        return PhoneTelling(context, store, { record to own }, { Doors(door(), null, door(), door()) }).apply { shade.isWatched = true }
    }
    private val up = Ledger("e", 1, listOf(Ledger.Entry("approval:a", "waits", About("approval", "a"), 1, true)), Ledger.Gap.NONE)

    @Test
    fun `refuse goes from the notification, which is gone then`() = runBlocking {
        val telling = telling(up)
        telling.shade.show(listOf(ring()))
        telling.press(Carried("approval:a", "waits", About("approval", "a"), null))
        assertEquals(listOf("""/waiting/approvals/a {"choice":"refuse"}"""), asked)
        assertNull(there("approval:a"))
    }

    @Test
    fun `an answer that may not have arrived, or that Score doesn't take, says so on the notification`() = runBlocking {
        val telling = telling(up)
        telling.shade.show(listOf(ring()))
        val press = Carried("approval:a", "waits", About("approval", "a"), null)
        says = Attempt.Silence(Failure(Why.NO_ANSWER, "C"))
        telling.press(press)
        assertEquals("Score didn’t answer. Open it to see whether that counted.", there("approval:a")!!.text)
        says = Attempt.Answer(409, true, """{"error":{"code":"conflict","message":"This was answered already."}}""")
        telling.press(press)
        assertEquals("This was answered already.", there("approval:a")!!.text)
    }

    @Test
    fun `on a locked phone a button does nothing`() = runBlocking {
        val telling = telling(up)
        telling.shade.show(listOf(ring()))
        keyguard.setIsDeviceLocked(true)
        telling.press(Carried("approval:a", "waits", About("approval", "a"), null))
        telling.press(Carried("question:q", "waits", About("question", "q"), "The mountain"))
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun `each way starts what it needs and ends the rest`() {
        val telling = telling()
        val jobs = context.getSystemService(JobScheduler::class.java)
        val app = shadowOf(RuntimeEnvironment.getApplication())
        telling.follow(null)
        assertEquals(0 to null, jobs.allPendingJobs.size to app.nextStartedService)
        telling.follow(Way.NOW_AND_THEN)
        assertEquals(1 to null, jobs.allPendingJobs.size to app.nextStartedService)
        jobs.allPendingJobs.single().run { assertTrue(isPeriodic && isPersisted && intervalMillis == 15 * 60_000L) }
        telling.follow(Way.AT_ONCE)
        assertEquals(StayService::class.java.name, app.nextStartedService.component!!.className)
        telling.follow(Way.NOT)
        assertEquals(0, jobs.allPendingJobs.size)
        assertFalse(telling.isStaying)
    }

    @Test
    fun `what others put into a start is no card`() {
        assertNull(AndroidShade.read(Intent()))
        assertNull(AndroidShade.read(Intent().putExtra("notice", "x").putExtra("kind", "waits").putExtra("what", "approval").putExtra("about", "")))
        assertNotNull(Robolectric.buildActivity(Activity::class.java))
    }
}
