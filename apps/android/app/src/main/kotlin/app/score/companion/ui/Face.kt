package app.score.companion.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import app.score.companion.core.api.Agent

// The bodies of apps/web/src/components/agent-shapes.ts, in the same box of 20, with the plain white eyes of the mock-up.

private fun circle(x: Double, y: Double, r: Double) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0Z"

private val bodies: Map<String, String> = mapOf(
    "ball" to circle(10.0, 10.0, 7.07),
    "drop" to "M7.58 2.37 C10.19 4.05 14.65 7.02 15.95 9.81 C17.44 13.16 15.02 17.63 10.37 17.63 C5.72 17.63 2.93 14.46 3.49 10.56 C3.86 7.95 5.72 5.16 7.58 2.37 Z",
    "triangle" to "M12.41 6.14 L16.44 13.06 A2.42 2.42 0 0 1 14.35 16.7 L5.65 16.7 A2.42 2.42 0 0 1 3.56 13.06 L7.59 6.14 A2.79 2.79 0 0 1 12.41 6.14 Z",
    "cloud" to circle(6.57, 11.55, 3.72) + circle(10.43, 8.11, 4.37) + circle(14.58, 10.24, 3.53) + circle(12.7, 13.91, 3.35) + circle(8.26, 14.41, 3.07),
    "pill" to "M7.13 4.94 L12.33 4.66 A5.21 5.21 0 0 1 17.8 9.59 L17.8 9.59 A5.21 5.21 0 0 1 12.87 15.06 L7.67 15.34 A5.21 5.21 0 0 1 2.2 10.41 L2.2 10.41 A5.21 5.21 0 0 1 7.13 4.94 Z",
    "cross" to circle(12.11, 14.15, 3.44) + circle(5.85, 12.11, 3.44) + circle(7.89, 5.85, 3.44) + circle(14.15, 7.89, 3.44) + circle(10.0, 10.0, 3.35),
    "flower" to circle(10.0, 4.79, 2.79) + circle(14.96, 8.39, 2.79) + circle(13.06, 14.21, 2.79) + circle(6.94, 14.21, 2.79) + circle(5.04, 8.39, 2.79) + circle(10.0, 10.0, 4.09),
    "square" to "M5.91 2.19H14.09A3.91 3.91 0 0 1 18 6.1V13.9A3.91 3.91 0 0 1 14.09 17.81H5.91A3.91 3.91 0 0 1 2 13.9V6.1A3.91 3.91 0 0 1 5.91 2.19Z",
    "blob" to "M5.72 4.42 C8.14 4.05 9.07 6.09 10.37 6.09 C11.67 6.09 12.79 4.05 15.39 4.61 C18 5.26 18.37 9.44 17.44 12.23 C16.32 15.39 13.16 16.7 10 16.7 C6.65 16.7 3.3 15.58 2.37 12.23 C1.54 9.07 2.75 4.88 5.72 4.42 Z",
)

/** Names that Score no longer offers are drawn as the nearest; so is one of a newer Score that this app doesn't know. */
private val retired = mapOf(
    "circle-dot" to "ball", "diamond" to "triangle", "gem" to "triangle", "hexagon" to "square", "octagon" to "square", "shield" to "blob",
    "heart" to "blob", "star" to "flower", "bolt" to "cross", "leaf" to "drop", "moon" to "drop", "cylinder" to "pill", "bubble" to "pill",
)

internal fun bodyOf(shape: String): String = bodies.getValue((retired[shape] ?: shape).takeIf(bodies::containsKey) ?: "ball")

/** The agent's colour and shape. Its name always stands beside it, so TalkBack passes over the picture. */
@Composable
fun Face(agent: Agent?, size: Dp) {
    val shape = agent?.shape ?: "ball"
    val body: Path = remember(shape) { PathParser().parsePathString(bodyOf(shape)).toPath() }
    val color = agent?.color?.let { Color(0xFF000000 or it.drop(1).toLong(16)) } ?: colors.muted
    Canvas(Modifier.size(size)) {
        // The mock-up's bodies nearly fill their box; Score's leave a little more air, so the box is drawn larger from its middle.
        val unit = this.size.width / 20f * 1.08f
        withTransform({ translate(center.x - 10 * unit, center.y - 10 * unit); scale(unit, unit, Offset.Zero) }) {
            drawPath(body, color)
            for (x in listOf(6f, 11f)) drawRoundRect(Color.White, Offset(x, 6.8f), Size(3f, 5.5f), CornerRadius(1.5f))
        }
    }
}
