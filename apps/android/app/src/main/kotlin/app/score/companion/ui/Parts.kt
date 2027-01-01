package app.score.companion.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// The pieces of the mock-up; its class names stand beside them.

internal val CardShape = RoundedCornerShape(20.dp)

/** `.cd`, and `.cd.w` for what waits for the person. */
@Composable
fun Card(
    modifier: Modifier = Modifier, waits: Boolean = false, padding: PaddingValues = PaddingValues(16.dp),
    onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit,
) {
    val shape = CardShape
    val line = if (waits) colors.you.copy(alpha = .55f).compositeOver(colors.line) else colors.line
    Column(
        modifier.fillMaxWidth().clip(shape).background(colors.card).border(1.dp, line, shape)
            .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick))
            .padding(padding),
        content = content,
    )
}

/** `.rw`: a row with a line under it, but for the last. */
@Composable
fun ListRow(isLast: Boolean, modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) = Column(Modifier.fillMaxWidth()) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 12.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically, content,
    )
    if (!isLast) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.line))
}

/** Two lines: what it is, and in muted words what about it. */
@Composable
fun RowScope.TwoLines(title: String, under: String?, titleColor: Color = colors.ink, oneLine: Boolean = false) = Column(Modifier.weight(1f)) {
    // Large letters beside a chip leave a name hardly any room, and it is the name that tells the rows apart.
    val most = if (!oneLine) Int.MAX_VALUE else if (LocalDensity.current.fontScale < 1.3f) 1 else 3
    Text(title, color = titleColor, style = Type.strong, maxLines = most, overflow = TextOverflow.Ellipsis)
    if (under != null) Text(under, color = colors.muted, style = Type.muted, maxLines = if (oneLine) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
}

enum class Tone { PLAIN, YOU, OK, NEW }

/** `.ch` */
@Composable
fun Chip(text: String, tone: Tone = Tone.PLAIN) {
    val (ground, ink) = when (tone) {
        Tone.PLAIN -> colors.raised to colors.soft
        Tone.YOU -> colors.youGround to colors.youInk
        Tone.OK -> colors.okGround to colors.ok
        Tone.NEW -> colors.violetGround to colors.violetInk
    }
    // As much room as the mock-up gives, and more with larger letters. Measured by the chip's own letters: Android makes large
    // sizes grow less than small ones, so 190.sp itself hardly grows.
    val widest = with(LocalDensity.current) { 190.dp * (Type.chip.fontSize.toDp().value / Type.chip.fontSize.value) }
    Text(
        text, Modifier.clip(RoundedCornerShape(12.dp)).background(ground).padding(horizontal = 10.dp, vertical = 3.dp).widthIn(max = widest),
        color = ink, style = Type.chip, maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
}

/** `YOU_LINE`: for the person too, and not the first choice. */
enum class ButtonLook { PLAIN, INK, YOU, YOU_LINE }

/** `.b`, `.b.p`, `.b.a`. `side`: the room beside its words. */
@Composable
fun Button(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, look: ButtonLook = ButtonLook.PLAIN, ink: Color? = null, isOn: Boolean = true, sign: Sign? = null, side: Dp = 18.dp) {
    val (ground, words) = when (look) {
        ButtonLook.PLAIN, ButtonLook.YOU_LINE -> Color.Transparent to colors.ink
        ButtonLook.INK -> colors.ink to colors.ground
        ButtonLook.YOU -> colors.you to colors.onYou
    }
    val shape = RoundedCornerShape(24.dp)
    Box(
        modifier.alpha(if (isOn) 1f else .45f).clip(shape).background(ground).border(BorderStroke(1.dp, if (look == ButtonLook.PLAIN) colors.line else if (look == ButtonLook.YOU_LINE) colors.you else ground), shape)
            .clickable(isOn, role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = side, vertical = 8.dp),
        Alignment.Center,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (sign != null) SignIcon(sign, null, 18.dp, ink ?: words)
            Text(text, color = ink ?: words, style = Type.strong, textAlign = TextAlign.Center)
        }
    }
}

/** `.sw`: the whole row is the switch, for the finger and for TalkBack. */
@Composable
fun SwitchRow(title: String, under: String, isOn: Boolean, isLast: Boolean, onChange: (Boolean) -> Unit) =
    ListRow(isLast, Modifier.toggleable(isOn, role = Role.Switch, onValueChange = onChange)) {
        TwoLines(title, under)
        val shape = RoundedCornerShape(15.dp)
        Box(
            Modifier.size(50.dp, 30.dp).clip(shape).background(if (isOn) colors.violet else colors.raised)
                .border(1.dp, if (isOn) colors.violet else colors.line, shape),
        ) {
            Box(
                Modifier.offset(if (isOn) 24.dp else 4.dp, 4.dp).size(22.dp).clip(CircleShape)
                    .background(if (isOn) Color.White else colors.muted),
            )
        }
    }

/** `.sec` */
@Composable
fun Section(text: String, top: Dp = 20.dp) =
    Text(text, Modifier.padding(start = 4.dp, top = top, end = 4.dp, bottom = 8.dp).semantics { heading() }, color = colors.muted, style = Type.section)

/** `.ib` with `.ib em`: the bell and how much waits. */
@Composable
fun Bell(waiting: Int, onClick: () -> Unit) {
    val says = when (waiting) {
        0 -> "What needs you: nothing"
        1 -> "What needs you: 1 thing"
        else -> "What needs you: $waiting things"
    }
    Box(Modifier.size(48.dp)) {
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick).semantics { contentDescription = says }, Alignment.Center) {
            SignIcon(Sign.BELL, null, 24.dp)
        }
        if (waiting > 0) Text(
            if (waiting > 99) "99+" else "$waiting",
            // Grows up and to the side, away from the bell, with larger letters.
            Modifier.align(Alignment.BottomStart).offset(25.dp, (-24).dp).defaultMinSize(minWidth = 19.dp).clip(RoundedCornerShape(10.dp)).background(colors.you)
                .padding(horizontal = 5.dp).clearAndSetSemantics { },
            color = colors.onYou, style = Type.badge, textAlign = TextAlign.Center,
        )
    }
}

/** `.ib`: a sign to press, as large as a thumb needs. */
@Composable
fun SignButton(sign: Sign, says: String, onClick: () -> Unit, modifier: Modifier = Modifier, ground: Color = Color.Transparent, ink: Color = colors.ink, isOn: Boolean = true) =
    Box(
        modifier.size(48.dp).clip(CircleShape).background(ground).clickable(isOn, role = Role.Button, onClick = onClick).semantics { contentDescription = says },
        Alignment.Center,
    ) { SignIcon(sign, null, tint = ink) }

/** `.mid`: one thing in the middle of the screen. Long texts and large letters scroll. */
@Composable
fun Middle(content: @Composable ColumnScope.() -> Unit) = ScrollingMiddle(PaddingValues(28.dp), 8.dp, content)

@Composable
fun MiddleText(text: String, modifier: Modifier = Modifier, maxWidth: Dp = 290.dp, color: Color = colors.muted) =
    Text(text, modifier.widthIn(max = maxWidth), color = color, style = Type.body, textAlign = TextAlign.Center)

/** The small line under a sentence about something that failed: a code to read out or to send as a picture. */
@Composable
fun Details(code: String?, modifier: Modifier = Modifier) {
    if (code != null) Text("Details: $code", modifier.padding(top = 4.dp), color = colors.muted, style = Type.under)
}

@Composable
fun MiddleTitle(text: String) =
    Text(text, Modifier.padding(top = 14.dp).semantics { heading() }, style = Type.hero, textAlign = TextAlign.Center)

/** The card of `Card`, over several lines of a list: each draws its part of it. */
@Composable
internal fun Modifier.partOfCard(isFirst: Boolean, isLast: Boolean): Modifier {
    val (ground, line) = colors.card to colors.line
    return fillMaxWidth().clipToBounds().drawBehind {
        val (round, wide) = CornerRadius(20.dp.toPx()) to 1.dp.toPx()
        // Drawn on beyond the edges, which cut it off.
        val top = if (isFirst) 0f else -2 * round.y
        val high = size.height - top + if (isLast) 0f else 2 * round.y
        drawRoundRect(ground, Offset(0f, top), Size(size.width, high), round)
        drawRoundRect(line, Offset(wide / 2, top + wide / 2), Size(size.width - wide, high - wide), round, Stroke(wide))
    }
}
