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

/** What can be switched off one by one in the phone's own settings, besides the switches under You › This phone. */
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

/** Android's drawer of notifications. What stands in it is known by the id that Score gave it. `awake`: keeps the phone awake for so many milliseconds. */
class AndroidShade(private val context: Context, private val awake: (Long) -> Unit = {}) : Shade {
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val power = context.getSystemService(PowerManager::class.java)
    private val keyguard = context.getSystemService(KeyguardManager::class.java)

    /** One in the drawer: what it says, in memory only and as long as this process lives, since when, and whether its words stand there now. */
    private class Stands(val ring: Ring, val since: Long, var hasWords: Boolean)
    private val known = LinkedHashMap<String, Stands>()
    /** What only the title is left of: Android had ended the app that put it there. */
    private val strangers = HashMap<String, String>()
    /** Cancelled a moment ago; Android's list may still have them. */
    private val gone = HashSet<String>()
    private val slowly = Slowly(this)
    private var lastSound: Long? = null

    /** The person looks at the app itself. */
    @Volatile
    var isLooking = false

    /** Somebody hears when the phone is locked, and takes the words away again. */
    @Volatile
    var isWatched = false

    init {
        manager.createNotificationChannels(Kind.entries.map { NotificationChannel(it.name, it.label, it.importance).apply { lockscreenVisibility = Notification.VISIBILITY_PRIVATE } })
        undressStrangers()
    }

    /** Unlocked, with the screen on, and somebody hears when that ends: a phone locks itself some seconds after its screen went dark. */
    val isOpen get() = isWatched && power.isInteractive && !keyguard.isDeviceLocked

    /** Those in the drawer, and those that come back to it in a moment. */
    private fun there(): Set<String> {
        val all = manager.activeNotifications.filter { it.id == ID }.mapNotNullTo(HashSet()) { it.tag }
        gone.retainAll(all)
        return all - gone + slowly.waiting
    }

    override val room: Int @Synchronized get() = MOST - there().size

    @Synchronized
    override fun show(rings: List<Ring>) {
        for (ring in rings) {
            // Whoever looks at Score sees what is finished and what is written there.
            if (isLooking && ring.kind != Ledger.WAITS) continue
            slowly.remove(ring.id)
            known[ring.id] = Stands(ring, System.currentTimeMillis(), false)
            post(ring.id, hasSound = !ring.isQuiet && !isLooking && isTimeForSound())
        }
    }

    /** One sound for what comes together. */
    private fun isTimeForSound(): Boolean {
        val now = SystemClock.elapsedRealtime()
        return (lastSound?.let { now - it >= BURST_MS } ?: true).also { if (it) lastSound = now }
    }

    @Synchronized
    override fun takeDown(ids: List<String>) = ids.forEach {
        known -= it
        strangers -= it
        slowly.remove(it)
        cancel(it)
    }

    private fun cancel(id: String) {
        gone += id
        manager.cancel(id, ID)
    }

    @Synchronized
    override fun count(all: Int, isLoud: Boolean) {
        if (all == 0) return manager.cancel(COUNT_ID)
        val hasSound = isLoud && !isLooking && isTimeForSound()
        val builder = plain(Kind.WAITS).setContentTitle("$all things wait in Score").setContentText("This phone can’t show them one by one. Open Score.")
            .setContentIntent(PendingIntent.getActivity(context, 0, Intent(context, OpenCard::class.java).setIdentifier("count"), PendingIntent.FLAG_IMMUTABLE))
            .setOnlyAlertOnce(!hasSound).setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_REMINDER)
        manager.notify(COUNT_ID, (if (hasSound) builder else builder.silent("count")).build())
    }

    /**
     * The phone was locked or unlocked. Locked, everything with words goes at once, for a change could be dropped and leave them there; it comes
     * back without them, one by one. Unlocked, the words come back the same way. One that the person wiped away stays away.
     */
    @Synchronized
    fun dress(isOpen: Boolean) {
        val there = there()
        known.keys.retainAll(there)
        for ((id, one) in known) {
            if (one.ring.notice?.text == null || id in slowly.waiting || one.hasWords == isOpen) continue
            if (!isOpen) cancel(id)
            // One that still stands there may be wiped away before its turn comes.
            later(id) { if (!isOpen || manager.activeNotifications.any { it.tag == id }) post(id, hasSound = false) }
        }
    }

    private fun later(id: String, go: () -> Unit) {
        slowly.put(id, go)
        awake((slowly.waiting.size + 1) * Slowly.PAUSE_MS)
    }

    /** Android ended this process while words stood in the drawer. Nobody knows them any more, and nobody would take them away when the phone is locked. */
    private fun undressStrangers() = manager.activeNotifications.filter { it.id == ID && it.notification.extras.getCharSequence(Notification.EXTRA_TEXT) != null }.forEach {
        // Made anew: Android's way back to a builder keeps the buttons.
        val old = it.notification
        val title = old.extras.getCharSequence(Notification.EXTRA_TITLE).toString()
        val new = plain(old.channelId).setContentTitle(title).setWhen(old.`when`).setContentIntent(old.contentIntent)
            .setOnlyAlertOnce(true).setAutoCancel(old.flags and Notification.FLAG_AUTO_CANCEL != 0).setVisibility(old.visibility).silent(it.tag).build()
        strangers[it.tag] = title
        cancel(it.tag)
        later(it.tag) { put(it.tag, new) }
    }

    /** What came of a button: a sentence in place of the words, also on one that this process didn't put there. */
    @Synchronized
    internal fun say(to: Carried, sentence: String) {
        slowly.remove(to.id)
        val one = known[to.id]
        val ring = one?.ring ?: Ring(to.id, to.about, to.kind, null, true)
        val said = wordsOf(ring, isOpen).let { it.copy(title = strangers[to.id] ?: it.title, text = sentence) }
        one?.hasWords = isOpen
        put(to.id, builderOf(ring, said, since = one?.since, hasSound = false).build())
    }

    private fun post(id: String, hasSound: Boolean) {
        val one = known[id] ?: return
        val said = wordsOf(one.ring, isOpen)
        one.hasWords = said.text != null
        put(id, builderOf(one.ring, said, one.since, hasSound).build())
    }

    private fun put(id: String, new: Notification) {
        gone -= id
        manager.notify(id, ID, new)
    }

    /** Nothing of Score goes on to a watch: there nobody takes the words away. */
    private fun plain(kind: Kind) = plain(kind.name)
    private fun plain(channel: String) = Notification.Builder(context, channel).setSmallIcon(R.drawable.ic_notice).setLocalOnly(true)

    /** Android has no word for "without a sound" on a channel that has one: a member of a group that leaves the sound to its head. */
    private fun Notification.Builder.silent(id: String) = setGroup(id).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)

    private fun builderOf(ring: Ring, said: NoticeWords, since: Long?, hasSound: Boolean): Notification.Builder {
        val kind = if (ring.isQuiet) Kind.QUIET else Kind.of(ring.kind)
        val builder = plain(kind).setContentTitle(said.title).setWhen(since ?: System.currentTimeMillis())
            .setContentIntent(opens(ring)).setOnlyAlertOnce(true).setAutoCancel(ring.kind != Ledger.WAITS)
            .setCategory(if (ring.kind == Ledger.WAITS) Notification.CATEGORY_REMINDER else Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            // For a locked phone that shows notifications without what is private in them.
            .setPublicVersion(plain(kind).setContentTitle(wordsOf(ring, false).title).build())
        if (!hasSound) builder.silent(ring.id)
        said.text?.let { builder.setContentText(it).setStyle(Notification.BigTextStyle().bigText(it)) }
        for (press in said.presses) builder.addAction(
            Notification.Action.Builder(null, press.label, if (press.opens) opens(ring) else answers(ring, press))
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
    fun line(isThere: Boolean): Notification = plain(Kind.LINE)
        .setContentTitle(if (isThere) "Score can reach this phone" else "Score isn’t reached now")
        .setContentText(if (isThere) "Change this under You › This phone in Score." else "It tries again by itself.")
        .setContentIntent(PendingIntent.getActivity(context, 0, Intent(context, OpenCard::class.java).setIdentifier("line"), PendingIntent.FLAG_IMMUTABLE))
        .setOngoing(true).setShowWhen(false).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_SERVICE).build()

    fun showLine(isThere: Boolean) = manager.notify(LINE_ID, line(isThere))
    val mayShow: Boolean get() = manager.areNotificationsEnabled()

    companion object {
        const val LINE_ID = 2
        private const val ID = 1
        private const val COUNT_ID = 3
        /** Android takes 50 of one app and says nothing of the rest. Besides these there are the line, the number, and one that comes meanwhile. */
        private const val MOST = 40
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
