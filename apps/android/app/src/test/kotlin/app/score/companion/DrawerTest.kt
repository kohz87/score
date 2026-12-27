package app.score.companion

import android.app.Application
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Looper
import android.os.SystemClock
import app.score.companion.core.Base64Url
import app.score.companion.core.api.About
import app.score.companion.core.api.Notice
import app.score.companion.core.api.Standing
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Mark
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.talk.News
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.LedgerStore
import app.score.companion.core.told.Ring
import app.score.companion.core.told.Teller
import app.score.companion.model.Doors
import app.score.companion.told.AndroidShade
import app.score.companion.told.Carried
import app.score.companion.told.PhoneTelling
import app.score.companion.told.StayService
import java.io.IOException
import java.time.Duration
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowNotificationManager
import org.robolectric.util.ReflectionHelpers

/** The drawer as Android really is: it takes no more than 50 of one app, and drops what changes too fast, without a word. */
@RunWith(RobolectricTestRunner::class)
@Config(application = CompanionApp::class, shadows = [DrawerTest.RealDrawer::class])
class DrawerTest {
    /** `NotificationManagerService`: a change of one that stands there is dropped above five a second, as its `RateEstimator` counts them. */
    @Implements(NotificationManager::class)
    class RealDrawer : ShadowNotificationManager() {
        @Implementation
        public override fun notify(tag: String?, id: Int, notification: Notification) {
            val stands = activeNotifications.any { it.tag == tag && it.id == id }
            if (stands && perSecond() > MOST_CHANGES || !stands && activeNotifications.size >= MOST_THERE) { dropped += 1; return }
            between = since()
            last = SystemClock.elapsedRealtime()
            super.notify(tag, id, notification)
        }

        private fun since(): Double {
            val gap = maxOf((SystemClock.elapsedRealtime() - (last ?: return 1_000.0)) / 1_000.0, 0.0005)
            return 0.7 * between + 0.3 * gap
        }
        private fun perSecond() = if (last == null) 0.0 else 1 / since()
    }

    private val app: Application get() = RuntimeEnvironment.getApplication()
    private val manager get() = app.getSystemService(NotificationManager::class.java)
    private val keyguard get() = shadowOf(app.getSystemService(KeyguardManager::class.java))
    private val there get() = manager.activeNotifications.toList()
    private fun one(id: String): Notification? = there.find { it.tag == id }?.notification
    private val Notification.title get() = extras.getCharSequence(Notification.EXTRA_TITLE).toString()
    private val Notification.text get() = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
    private fun pass(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun ring(n: Int, text: String? = "The words of $n") =
        About("approval", "$n").let { Ring("approval:$n", it, "waits", Notice("approval:$n", "waits", "builder asks for your OK", text, it), false) }

    @Before
    fun fresh() {
        last = null; between = 1_000.0; dropped = 0
        keyguard.setIsDeviceLocked(false)
    }

    @Test
    fun `locked, no word of the forty stays, though Android drops what changes too fast`() {
        val shade = AndroidShade(app).apply { isWatched = true }
        val all = List(40, ::ring)
        for (ring in all) { shade.show(listOf(ring)); pass(1) }
        assertEquals(40, there.count { it.notification.text != null })
        keyguard.setIsDeviceLocked(true)
        shade.dress(false)
        assertEquals("Words stayed on a locked phone", 0, there.count { it.notification.text != null || it.notification.actions != null })
        pass(30)
        assertEquals(all.map { it.id }.toSet(), there.map { it.tag }.toSet())
        assertTrue(there.all { it.notification.text == null && it.notification.title == "builder asks for your OK" })
        keyguard.setIsDeviceLocked(false)
        shade.dress(true)
        pass(30)
        assertEquals(40, there.count { it.notification.text != null })
        assertEquals(0, dropped)
    }

    @Test
    fun `locked and unlocked at any moment, words stand there only on an open phone, and what was answered or wiped away doesn't come back`() {
        val random = kotlin.random.Random(20261226)
        val shade = AndroidShade(app).apply { isWatched = true }
        val open = mutableSetOf<String>()
        var n = 0
        var isLocked = false
        repeat(600) {
            when (random.nextInt(8)) {
                0, 1 -> if (open.size < 40) ring(n++).let { ring -> shade.show(listOf(ring)); open += ring.id }
                2 -> open.randomOrNull(random)?.let { id -> shade.takeDown(listOf(id)); open -= id }
                3 -> there.randomOrNull(random)?.let { manager.cancel(it.tag, it.id); open -= it.tag }
                4, 5 -> { isLocked = !isLocked; keyguard.setIsDeviceLocked(isLocked); shade.dress(!isLocked) }
                else -> shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(random.nextLong(900)))
            }
            assertTrue(!isLocked || there.none { it.notification.text != null })
            assertTrue(there.map { it.tag }.all { it in open })
        }
        pass(60)
        assertEquals(open, there.map { it.tag }.toSet())
        assertTrue(there.all { (it.notification.text == null) == isLocked })
        assertTrue("$n", n > 50)
    }

    @Test
    fun `after Android ended the app no word of thirty stays`() {
        AndroidShade(app).apply { isWatched = true }.let { shade -> repeat(30) { shade.show(listOf(ring(it))); pass(1) } }
        last = SystemClock.elapsedRealtime(); between = 0.001
        AndroidShade(app)
        assertEquals(0, there.count { it.notification.text != null })
        pass(30)
        assertEquals(30, there.size)
        assertTrue(there.all { it.notification.text == null && it.notification.actions == null && it.notification.title == "builder asks for your OK" })
    }

    @Test
    fun `above forty one line says how many wait, and it goes with the last of them`() {
        val store = object : LedgerStore { var kept = Ledger("e", 1, emptyList(), Ledger.Gap.NONE); override fun read() = kept; override fun write(ledger: Ledger) { kept = ledger } }
        val shade = AndroidShade(app).apply { isWatched = true }
        val teller = Teller(store, shade)
        fun hear(news: List<News>, seq: Long) = runBlocking { teller.step { it.take(news, Mark("e", seq)) } }
        fun line() = there.find { it.id == 3 }?.notification
        fun tell(all: List<Int>) { for (n in all) { hear(listOf(News.Told(ring(n).notice!!)), 2L + n); pass(1) } }
        tell((0 until 40).toList())
        assertNull(line())
        tell((40 until 60).toList())
        assertEquals(40, there.count { it.id == 1 })
        assertEquals("60 things wait in Score", line()!!.title)
        assertTrue(line()!!.flags and Notification.FLAG_LOCAL_ONLY != 0)
        assertEquals(0, dropped)
        // Answered on the web: those that had no room come up, and then nothing is too much any more.
        hear(listOf(News.Stands(Standing((30 until 60).map { Standing.One("approval:$it", About("approval", "$it")) }))), 100)
        pass(30)
        assertNull(line())
        assertEquals((30 until 60).map { "approval:$it" }.toSet(), there.filter { it.id == 1 }.map { it.tag }.toSet())
        assertEquals("The words of 59", one("approval:59")!!.text)
        hear(listOf(News.Stands(Standing(emptyList()))), 101)
        assertEquals(0, there.size)
    }

    @Test
    fun `nothing of it goes to a watch`() {
        fun Notification.isLocal() = flags and Notification.FLAG_LOCAL_ONLY != 0
        val shade = AndroidShade(app).apply { isWatched = true }
        shade.show(listOf(ring(1)))
        assertTrue(one("approval:1")!!.isLocal())
        shade.dress(false)
        pass(5)
        assertTrue(one("approval:1")!!.isLocal())
        assertTrue(shade.line(true).isLocal())
        shade.dress(true)
        pass(5)
        AndroidShade(app)
        pass(5)
        assertTrue(one("approval:1")!!.isLocal())
    }

    // The connection

    private val own = HeldCertificate.Builder().ecdsa256().build().let { PhoneIdentity(it.certificate, it.keyPair.private) }
    private val record = LinkRecord(Base64Url.of(ByteArray(32)), listOf(Address("10.0.0.1", 1)), null, way = Way.AT_ONCE)
    private val connected = CompletableDeferred<Unit>()
    private var says: Attempt = Attempt.Silence(Failure(Why.NO_ANSWER, "C"))
    private val road = object : Road {
        override suspend fun ask(ask: Ask): Attempt = says
        override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt { opened(); connected.complete(Unit); awaitCancellation() }
        override fun close() = Unit
    }
    private fun door() = Door(listOf(Address("10.0.0.1", 1)), null, { road })
    private fun telling(store: LedgerStore = object : LedgerStore { var kept = Ledger(); override fun read() = kept; override fun write(ledger: Ledger) { kept = ledger } }) =
        PhoneTelling(app, store, { record to own }, { Doors(door(), null, door(), door()) }, { door() })

    /** The service takes it from the app, as on a phone. */
    private fun give(telling: PhoneTelling) {
        val phone = ReflectionHelpers.callInstanceMethod<Any>(app, "getPhone")
        ReflectionHelpers.setField(phone, "telling\$delegate", lazyOf(telling))
    }

    @Test
    fun `started once more while Score is there, the quiet line goes on saying so`(): Unit = runBlocking {
        give(telling())
        val service = Robolectric.buildService(StayService::class.java, Intent()).create().startCommand(0, 1)
        fun line() = there.single { it.id == AndroidShade.LINE_ID }.notification.title
        connected.await()
        val until = System.currentTimeMillis() + 5_000
        while (line() != "Score can reach this phone" && System.currentTimeMillis() < until) Thread.sleep(10)
        assertEquals("Score can reach this phone", line())
        service.startCommand(0, 2)
        shadowOf(service.get()).lastForegroundNotification.let { assertEquals("Score can reach this phone", it.title) }
        assertEquals("Score can reach this phone", line())
        service.destroy()
    }

    @Test
    fun `when the service ends nobody hears any more that the phone is locked, so the words go`() {
        val telling = telling().also(::give)
        val service = Robolectric.buildService(StayService::class.java, Intent()).create()
        telling.shade.show(listOf(ring(1)))
        assertEquals("The words of 1", one("approval:1")!!.text)
        service.destroy()
        pass(5)
        assertNull(one("approval:1")!!.text)
        telling.shade.show(listOf(ring(2)))
        assertNull(one("approval:2")!!.text)
    }

    @Test
    fun `a look at a store that can't be read now fails and nothing else`() = runBlocking {
        val broken = object : LedgerStore { override fun read(): Ledger = throw IOException("No key"); override fun write(ledger: Ledger): Unit = throw IOException("No key") }
        assertFalse(telling(broken).lookOnce())
    }

    @Test
    fun `a no that failed after Android had ended the app says so too`(): Unit = runBlocking {
        AndroidShade(app).apply { isWatched = true }.show(listOf(ring(1)))
        val telling = telling()
        telling.shade.isWatched = true
        telling.press(Carried("approval:1", "waits", About("approval", "1"), null))
        pass(5)
        one("approval:1")!!.run {
            assertEquals("Score didn’t answer. Open it to see whether that counted.", text)
            assertEquals("builder asks for your OK", title)
        }
    }

    companion object {
        private const val MOST_CHANGES = 5.0
        private const val MOST_THERE = 50
        private var last: Long? = null
        private var between = 1_000.0
        private var dropped = 0
    }
}
