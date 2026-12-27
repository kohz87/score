package app.score.companion.core.screen

/** So large a press makes it, as in the mock-up. */
const val PRESSED_ZOOM = 2.1f
const val MOST_ZOOM = 5f

/**
 * A picture in a window of its own shape. `x` and `y`: the corner of the window on the enlarged picture, in windows. No place outside the
 * picture can be shown, whatever a finger does.
 */
@ConsistentCopyVisibility
data class Zoom private constructor(val scale: Float, val x: Float, val y: Float) {
    val isOn: Boolean get() = scale > 1f

    /** Large around the place that was pressed, or back to the whole. Places in the window go from 0 to 1. */
    fun pressed(atX: Float, atY: Float): Zoom = if (isOn) WHOLE else pinched(PRESSED_ZOOM, atX, atY)

    /** The picture follows the finger. */
    fun dragged(byX: Float, byY: Float): Zoom = of(scale, x - byX, y - byY)

    /** What lies between the fingers stays there. */
    fun pinched(by: Float, atX: Float, atY: Float): Zoom {
        val now = (scale * by).orWhole().coerceIn(1f, MOST_ZOOM)
        return of(now, (x + atX) / scale * now - atX, (y + atY) / scale * now - atY)
    }

    companion object {
        val WHOLE = Zoom(1f, 0f, 0f)
        private fun Float.orWhole() = if (isFinite()) this else 1f
        private fun Float.within(scale: Float) = if (isFinite()) coerceIn(0f, scale - 1f) else 0f
        private fun of(scale: Float, x: Float, y: Float) = if (scale <= 1f) WHOLE else Zoom(scale, x.within(scale), y.within(scale))
    }
}
