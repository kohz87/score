package app.score.companion.told

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.os.IBinder
import android.os.SystemClock
import app.score.companion.CompanionApp

/**
 * "At once": keeps the app's own connection while nobody looks, with the quiet line that Android wants for it. Its kind is `specialUse`:
 * the other kinds are for something else, or end after some hours (docs/ANDROID.md, "Told in good time").
 */
class StayService : Service() {
    private val telling get() = (application as CompanionApp).telling
    private val connectivity get() = getSystemService(ConnectivityManager::class.java)

    private val networks = object : ConnectivityManager.NetworkCallback() {
        private var last: Network? = null
        private var isBlocked = false

        fun from(network: Network?) = apply { last = network }

        override fun onAvailable(network: Network) {
            if (network != last) telling.hurry()
            last = network
        }

        /** Doze and the like shut the network and open it again; what was connected before may be dead without knowing it. */
        override fun onBlockedStatusChanged(network: Network, blocked: Boolean) {
            if (isBlocked && !blocked) telling.hurry()
            isBlocked = blocked
        }
    }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = telling.shade.run { dress(intent.action != Intent.ACTION_SCREEN_OFF && isOpen) }
    }

    override fun onCreate() {
        super.onCreate()
        registerReceiver(screen, IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_USER_PRESENT) })
        telling.shade.isWatched = true
        connectivity.registerDefaultNetworkCallback(networks.from(connectivity.activeNetwork))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            startForeground(AndroidShade.LINE_ID, telling.shade.line(false))
        } catch (_: IllegalStateException) {
            // Android 12 and later may refuse a start that no person caused. The job looks from time to time, and tries this again.
            stopSelf()
            return START_NOT_STICKY
        }
        planCheck(this)
        telling.stay(telling.shade::showLine, ::stopSelf)
        return START_STICKY
    }

    override fun onDestroy() {
        telling.leave()
        connectivity.unregisterNetworkCallback(networks)
        unregisterReceiver(screen)
        // Nobody hears any more when the phone is locked.
        telling.shade.run { isWatched = false; dress(false) }
        getSystemService(AlarmManager::class.java).cancel(checkOf(this))
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHECK_MS = 15 * 60_000L

        /** False: Android doesn't allow it now. */
        fun start(context: Context): Boolean = try {
            context.startForegroundService(Intent(context, StayService::class.java))
            true
        } catch (_: IllegalStateException) {
            false
        }

        fun end(context: Context) { context.stopService(Intent(context, StayService::class.java)) }

        private fun checkOf(context: Context): PendingIntent =
            PendingIntent.getBroadcast(context, 0, Intent(context, Starts::class.java).setAction(Starts.CHECK), PendingIntent.FLAG_IMMUTABLE)

        /** Not to the minute, so that Android can put it together with others; and also while the phone sleeps deeply, though rarer then. */
        fun planCheck(context: Context) = context.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + CHECK_MS, checkOf(context))
    }
}
