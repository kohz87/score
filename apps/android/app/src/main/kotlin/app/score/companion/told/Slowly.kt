package app.score.companion.told

import android.os.Handler
import android.os.Looper

/**
 * One after the other, with a pause before each. Android drops what an app changes in its drawer more than five times a second, and tells
 * nobody; and what was just cancelled counts as still there for a moment. Its owner locks around each call.
 */
internal class Slowly(private val lock: Any) {
    private val hand = Handler(Looper.getMainLooper())
    private val left = LinkedHashMap<String, () -> Unit>()
    private var isRunning = false

    val waiting: Set<String> get() = left.keys

    fun put(id: String, go: () -> Unit) {
        left[id] = go
        if (!isRunning) next()
    }

    fun remove(id: String) { left -= id }

    private fun next() {
        isRunning = true
        hand.postDelayed(::one, PAUSE_MS)
    }

    private fun one() = synchronized(lock) {
        isRunning = false
        val id = left.keys.firstOrNull() ?: return@synchronized
        left.remove(id)?.invoke()
        if (left.isNotEmpty()) next()
    }

    companion object { const val PAUSE_MS = 300L }
}
