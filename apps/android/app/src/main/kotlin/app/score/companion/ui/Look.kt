package app.score.companion.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.score.companion.R

/** The colours of the mock-up, under its own names: `bg`, `p1` to `p3`, `ln`, `ink`, `mut`, `soft`, `vio`, `you`, `ok`, `bad`. */
@Immutable
data class ScoreColors(
    val ground: Color, val panel: Color, val card: Color, val raised: Color, val line: Color,
    val ink: Color, val muted: Color, val soft: Color,
    val violet: Color, val violetGround: Color, val violetInk: Color,
    val you: Color, val youGround: Color, val youInk: Color,
    val ok: Color, val okGround: Color, val bad: Color,
) {
    /** What stands on amber, in both looks. */
    val onYou = Color(0xFF1A1300)

    /** Under white words, in both looks: the violet of the light one, for on the other's they can't be read well. */
    val floating = Color(0xFF6A58EA)
}

val DarkColors = ScoreColors(
    ground = Color(0xFF111318), panel = Color(0xFF16191F), card = Color(0xFF1C2027), raised = Color(0xFF2A303B), line = Color(0xFF2D333E),
    ink = Color(0xFFECEEF2), muted = Color(0xFFA1A8B4), soft = Color(0xFFCBD0D9),
    violet = Color(0xFF8F80FF), violetGround = Color(0xFF2A2550), violetInk = Color(0xFFC9C1FF),
    you = Color(0xFFE8B03A), youGround = Color(0xFF392E14), youInk = Color(0xFFF4CF7C),
    ok = Color(0xFFA4E8CD), okGround = Color(0xFF1B3B30), bad = Color(0xFFF4AAB6),
)
val LightColors = ScoreColors(
    ground = Color(0xFFF4F5F8), panel = Color(0xFFFBFBFD), card = Color(0xFFFFFFFF), raised = Color(0xFFE7E9F0), line = Color(0xFFD8DCE4),
    ink = Color(0xFF1B1D23), muted = Color(0xFF5C6270), soft = Color(0xFF3B404B),
    violet = Color(0xFF6A58EA), violetGround = Color(0xFFE9E5FF), violetInk = Color(0xFF4A3AC0),
    you = Color(0xFFE0A526), youGround = Color(0xFFFBEECB), youInk = Color(0xFF6D4900),
    ok = Color(0xFF17694A), okGround = Color(0xFFD9F2E6), bad = Color(0xFFA8263F),
)

/** Inter holds the Latin letters; for every other one Android takes the phone's own font by itself. */
private val Inter = FontFamily(
    Font(R.font.inter_400, FontWeight.Normal),
    Font(R.font.inter_500, FontWeight.Medium),
    Font(R.font.inter_600, FontWeight.SemiBold),
    Font(R.font.inter_700, FontWeight.Bold),
)

/** As CSS does it: the whole line height counts, above the first line and under the last one too. */
private val WholeLines = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)

private fun style(size: Double, weight: FontWeight = FontWeight.Normal, line: Double = 1.42, spacing: Double = 0.0) =
    TextStyle(fontFamily = Inter, fontSize = size.sp, fontWeight = weight, lineHeight = (size * line).sp, letterSpacing = spacing.em, lineHeightStyle = WholeLines, textDirection = TextDirection.Content)

/** The sizes of the mock-up, each named for where it stands. */
object Type {
    val body = style(15.0)
    val strong = style(15.0, FontWeight.SemiBold)
    val muted = style(13.5)
    val section = style(13.5, FontWeight.Medium)
    val chip = style(13.0, FontWeight.Medium)
    val place = style(24.0, FontWeight.Bold, spacing = -0.02)
    val agent = style(17.0, FontWeight.Bold)
    val under = style(13.0)
    val card = style(16.0, FontWeight.Bold, line = 1.3)
    val sheet = style(20.0, FontWeight.Bold, spacing = -0.01)
    val hero = style(26.0, FontWeight.Bold, line = 1.15, spacing = -0.02)
    val writer = style(14.0, FontWeight.Bold)
    val tab = style(12.5)
    val input = style(16.0, line = 1.4)
    val title = style(22.0, FontWeight.SemiBold, line = 1.3, spacing = -0.01)
    val note = style(16.0, line = 1.55)
    val badge = style(12.0, FontWeight.Bold, line = 1.58)
    val amount = style(40.0, FontWeight.SemiBold, line = 1.1, spacing = -0.03)
    val price = style(19.0, FontWeight.Bold)
    val digits = style(44.0, FontWeight.Bold, line = 1.2, spacing = 0.02)
}

private val LocalColors = staticCompositionLocalOf { DarkColors }

val colors: ScoreColors
    @Composable get() = LocalColors.current

/** Material gives ripples, focus and accessibility; what it looks like is Score's. */
@Composable
fun ScoreLook(isDark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val own = if (isDark) DarkColors else LightColors
    val base = if (isDark) darkColorScheme() else lightColorScheme()
    val scheme = base.copy(
        primary = own.violet, background = own.ground, onBackground = own.ink, surface = own.ground, onSurface = own.ink,
        onSurfaceVariant = own.muted, outline = own.line, error = own.bad,
    )
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(LocalColors provides own, LocalContentColor provides own.ink, LocalTextStyle provides Type.body.copy(color = own.ink), content = content)
    }
}
