package app.score.companion.told

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import app.score.companion.R
import app.score.companion.core.api.About
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.Ring
import app.score.companion.core.told.Shade

/** What can be switched off one by one in the phone's own settings, besides the switches under You. */
internal enum class Kind(val label: String, val importance: Int) {
    WAITS("Something needs you", NotificationManager.IMPORTANCE_HIGH),
    DONE("A task is finished", NotificationManager.IMPORTANCE_DEFAULT),
    TOLD("An agent writes to you", NotificationManager.IMPORTANCE_HIGH),
    MESSAGE("Every message of an agent", NotificationManager.IMPORTANCE_DEFAULT),
    QUIET("In quiet hours", NotificationManager.IMPORTANCE_LOW),
    /** The line that Android wants to see while an app stays connected. */
    LINE("Stays connected", NotificationManager.IMPORTANCE_LOW);

    companion object {
        fun of(kind: String) = when (kind) { "done" -> DONE; "told" -> TOLD; "message" -> MESSAGE; else -> WAITS }
    }
}

/** Android's drawer of notifications. What stands in it is known by the id that Score gave it. */
class AndroidShade(private val context: Context) : Shade {
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val power = context.getSystemService(PowerManager::class.java)
    private val keyguard = context.getSystemService(KeyguardManager::class.java)

    /** The words, in memory only and as long as this process lives; the drawer itself is Android's. */
    private val words = LinkedHashMap<String, Ring>()
    private var lastSound: Long? = null

    /** The person looks at the app itself. */
    @Volatile
    var isLooking = false

    /** Somebody hears when the phone is locked, and takes the words away again. */
    @Volatile
    var isWatched = false

    init {
        manager.createNotificationChannels(Kind.entries.map { NotificationChannel(it.name, it.label, it.importance).apply { lockscreenVisibility = Notification.VISIBILITY_PRIVATE } })
        dressStrangers()
    }

    /** Unlocked, with the screen on, and somebody hears when that ends: a phone locks itself some seconds after its screen went dark. */
    val isOpen get() = isWatched && power.isInteractive && !keyguard.isDeviceLocked

    @Synchronized
    override fun show(rings: List<Ring>) {
        for (ring in rings) {
            // Whoever looks at Score sees what is finished and what is written there.
            if (isLooking && ring.kind != Ledger.WAITS) continue
            words[ring.id] = ring
            if (words.size > MOST) words.remove(words.keys.first())
            post(ring, isOpen, hasSound = !ring.isQuiet && !isLooking && isTimeForSound())
        }
    }

    /** One sound for what comes together. */
    private fun isTimeForSound(): Boolean {
        val now = SystemClock.elapsedRealtime()
        return (lastSound?.let { now - it >= BURST_MS } ?: true).also { if (it) lastSound = now }
    }

    @Synchronized
    override fun takeDown(ids: List<String>) = ids.forEach {
        words -= it
        manager.cancel(it, ID)
    }

    /** The phone was locked or unlocked: the same notifications, with other words. One that the person wiped away stays away. */
    @Synchronized
    fun dress(isOpen: Boolean) {
        val there = manager.activeNotifications.mapNotNullTo(HashSet()) { it.tag }
        words.keys.retainAll(there)
        for (ring in words.values) if (ring.notice?.text != null) post(ring, isOpen, hasSound = false)
    }

    /** Android ended this process while words stood in the drawer. Nobody knows them any more, and nobody would take them away when the phone is locked. */
    private fun dressStrangers() = manager.activeNotifications.filter { it.id == ID && it.notification.extras.getCharSequence(Notification.EXTRA_TEXT) != null }.forEach {
        // Made anew: Android's way back to a builder keeps the buttons.
        val old = it.notification
        manager.notify(
            it.tag, ID,
            Notification.Builder(context, old.channelId).setSmallIcon(R.drawable.ic_notice).setContentTitle(old.extras.getCharSequence(Notification.EXTRA_TITLE))
                .setContentIntent(old.contentIntent).setOnlyAlertOnce(true).setAutoCancel(old.flags and Notification.FLAG_AUTO_CANCEL != 0).setVisibility(old.visibility).build(),
        )
    }

    /** What came of a button: a sentence in place of the words. */
    @Synchronized
    fun say(id: String, sentence: String) {
        val ring = words[id] ?: return
        manager.notify(id, ID, builderOf(ring, wordsOf(ring, isOpen).copy(text = sentence), hasSound = false).build())
    }

    private fun post(ring: Ring, isOpen: Boolean, hasSound: Boolean) =
        manager.notify(ring.id, ID, builderOf(ring, wordsOf(ring, isOpen), hasSound).build())

    private fun builderOf(ring: Ring, said: NoticeWords, hasSound: Boolean): Notification.Builder {
        val kind = if (ring.isQuiet) Kind.QUIET else Kind.of(ring.kind)
        val builder = Notification.Builder(context, kind.name).setSmallIcon(R.drawable.ic_notice).setContentTitle(said.title)
            .setContentIntent(opens(ring)).setOnlyAlertOnce(true).setAutoCancel(ring.kind != Ledger.WAITS)
            .setCategory(if (ring.kind == Ledger.WAITS) Notification.CATEGORY_REMINDER else Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            // For a locked phone that shows notifications without what is private in them.
            .setPublicVersion(Notification.Builder(context, kind.name).setSmallIcon(R.drawable.ic_notice).setContentTitle(wordsOf(ring, false).title).build())
        // Android has no word for "without a sound" on a channel that has one: a member of a group that leaves the sound to its head.
        if (!hasSound) builder.setGroup(ring.id).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
        said.text?.let { builder.setContentText(it).setStyle(Notification.BigTextStyle().bigText(it)) }
        for (press in said.presses) builder.addAction(
            Notification.Action.Builder(null, press.label, if (press == Press.Look) opens(ring) else answers(ring, press))
                .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setAuthenticationRequired(true) }.build(),
        )
        return builder
    }

    /** Only which one it is. Nobody but this app can start what it leads to, and nobody can change it. */
    private fun opens(ring: Ring): PendingIntent =
        PendingIntent.getActivity(context, 0, about(ring, OpenCard::class.java, ring.id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun answers(ring: Ring, press: Press): PendingIntent = PendingIntent.getBroadcast(
        context, 0,
        about(ring, PressedButton::class.java, "${ring.id}\n${press.label}").apply { if (press is Press.Answer) putExtra(ANSWER, press.label) },
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun about(ring: Ring, part: Class<*>, name: String) =
        Intent(context, part).setIdentifier(name).putExtra(NOTICE, ring.id).putExtra(KIND, ring.kind).putExtra(WHAT, ring.about.what).putExtra(ABOUT, ring.about.id)

    /** The quiet line of the connection. */
    fun line(isThere: Boolean): Notification = Notification.Builder(context, Kind.LINE.name).setSmallIcon(R.drawable.ic_notice)
        .setContentTitle(if (isThere) "Score can reach this phone" else "Score isn’t reached now")
        .setContentText(if (isThere) "Change this under You in Score." else "It tries again by itself.")
        .setContentIntent(PendingIntent.getActivity(context, 0, Intent(context, OpenCard::class.java).setIdentifier("line"), PendingIntent.FLAG_IMMUTABLE))
        .setOngoing(true).setShowWhen(false).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_SERVICE).build()

    fun showLine(isThere: Boolean) = manager.notify(LINE_ID, line(isThere))
    val mayShow: Boolean get() = manager.areNotificationsEnabled()

    companion object {
        const val LINE_ID = 2
        private const val ID = 1
        private const val MOST = 100
        private const val BURST_MS = 5_000L
        private const val NOTICE = "notice"
        private const val KIND = "kind"
        private const val WHAT = "what"
        private const val ABOUT = "about"
        private const val ANSWER = "answer"

        /** What one of the notifications above carries; null: nothing of the kind. */
        internal fun read(from: Intent): Carried? {
            val (id, kind, what, about) = listOf(NOTICE, KIND, WHAT, ABOUT).map { from.getStringExtra(it) ?: return null }
            return try { Carried(id, kind, About(what, about), from.getStringExtra(ANSWER)) } catch (_: IllegalArgumentException) { null }
        }
    }
}

internal class Carried(val id: String, val kind: String, val about: About, val answer: String?)
