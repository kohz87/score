package app.score.companion.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The line icons of the mock-up: a box of 24, lines of 1.9. */
enum class Sign(path: String) {
    HOME("M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"),
    CHAT("M4 5h16v11H10l-5 4v-4H4z"),
    TASKS("M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z"),
    YOU("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c.8-4 3.7-5.5 7.5-5.5s6.7 1.5 7.5 5.5"),
    BELL("M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"),
    CHECK("M5 12.5l4.5 4.5L19 7.5"),
    RIGHT("M9 5l7 7-7 7"),
    CLOCK("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2"),
    FINGER("M6 11a6 6 0 0 1 12 0c0 3-.3 5.5-1 8M9 20c1-2.5 1.2-5.5 1.2-8.5a1.8 1.8 0 0 1 3.6 0c0 3.5-.4 6.5-1.6 9.5M6.3 16.5c.4-1.6.5-3.2.5-5"),
    CLOSE("M6 6l12 12M18 6L6 18"),
    FILE("M7 3h7l4 4v14H7zM14 3v4h4"),
    BACK("M15 5l-7 7 7 7"),
    DOWN("M5 9l7 7 7-7"),
    PLUS("M12 5v14M5 12h14"),
    SEND("M12 19V5M6 11l6-6 6 6"),
    MIC("M12 15a3 3 0 0 0 3-3V7a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zM6 12a6 6 0 0 0 12 0M12 18v3"),
    SAVE("M12 4v11M8 11l4 4 4-4M5 20h14"),
    PHOTO("M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01"),
    CAMERA("M4 8h4l2-3h4l2 3h4v11H4zM12 16.500a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"),
    STOP("M7 7h10v10H7z"),
    SEARCH("M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500"),
    BARS("M4 20h16M7 16v-5M12 16V6M17 16v-8"),
    TEAM("M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM3 19c.6-3.200 2.800-4.500 6-4.500s5.400 1.300 6 4.500M16 4.500a3.500 3.500 0 0 1 0 6M18 14.800c1.700.7 2.700 2 3 4.200"),
    PHONE("M7 3h10v18H7zM11 18h2"),
    LOCK("M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3"),
    SCREEN("M3 5h18v11H3zM9 20h6M12 16v4"),
    FULL("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"),
    BOOK("M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10M9 8h5"),
    FOLDER("M3 6h6l2 2h10v11H3z"),
    PEN("M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"),
    BIN("M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"),
    DOTS("M4.500 12a.5 .5 0 1 0 1 0a.5 .5 0 1 0-1 0M11.500 12a.5 .5 0 1 0 1 0a.5 .5 0 1 0-1 0M18.500 12a.5 .5 0 1 0 1 0a.5 .5 0 1 0-1 0"),
    UNDO("M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4"),
    HEADING("M6 5v14M18 5v14M6 12h12"),
    BOLD("M7 5h6a3.500 3.500 0 0 1 0 7H7zM7 12h7a3.500 3.500 0 0 1 0 7H7z"),
    ITALIC("M10 5h8M6 19h8M14 5l-4 14"),
    HASH("M5 9h15M4 15h15M10 4L8 20M16 4l-2 16"),
    BOX("M5 5h14v14H5zM8.500 12l2.500 2.500 4.500-5"),
    LIST("M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01"),
    TABLE("M4 5h16v14H4zM4 10h16M4 14.500h16M10 5v14"),
    LINK("M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1.200 1.200M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1.200-1.200"),
    MINUS("M5 12h14");

    val image: ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).addPath(
        addPathNodes(path),
        stroke = SolidColor(Color.Black),
        strokeLineWidth = 1.9f,
        strokeLineCap = StrokeCap.Round,
        strokeLineJoin = StrokeJoin.Round,
    ).build()
}

/** `says` is what TalkBack reads; null when the words beside it say it already. */
@Composable
fun SignIcon(sign: Sign, says: String?, size: Dp = 22.dp, tint: Color = colors.ink) =
    Icon(sign.image, says, Modifier.size(size), tint)

/** The mark of Score: two violet lines around three of the text's colour. */
@Composable
fun Logo(size: Dp) {
    val ink = colors.ink
    Canvas(Modifier.size(size)) {
        val unit = this.size.width / 48f
        fun line(color: Color, from: Float, to: Float, y: Float) = drawLine(
            color, Offset((from - 8) * unit, (y - 8) * unit), Offset((to - 8) * unit, (y - 8) * unit), 6.4f * unit, StrokeCap.Round,
        )
        line(Color(0xFF8F80FF), 23f, 48f, 13f)
        line(Color(0xFF8F80FF), 16f, 41f, 51f)
        line(ink, 15f, 27f, 22.5f)
        line(ink, 21f, 43f, 32f)
        line(ink, 37f, 49f, 41.5f)
    }
}
