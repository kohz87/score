package app.score.companion.core.keep

/**
 * When the app asks for the finger. `now` is a clock that never goes back and runs while the phone sleeps, so that nobody opens the
 * app by changing the time.
 */
class AppLock(private val now: () -> Long) {
    private var leftAt: Long? = null

    /** Locked from the first moment: a new start always asks. */
    var isLocked = true
        private set

    fun left() {
        if (leftAt == null) leftAt = now()
    }

    fun cameBack(lockAfterMinutes: Int) {
        val away = leftAt?.let { now() - it }
        leftAt = null
        if (away != null && away >= lockAfterMinutes * 60_000L) isLocked = true
    }

    /** The system's question may take the app from the screen for a moment; that isn't being away. */
    fun opened() {
        leftAt = null
        isLocked = false
    }
}
