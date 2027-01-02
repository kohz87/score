package app.score.companion.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.model.At

enum class Tab(val label: String, val sign: Sign, val at: At) {
    HOME("Home", Sign.HOME, At.HOME), CHATS("Chats", Sign.CHAT, At.CHATS), TASKS("Tasks", Sign.TASKS, At.TASKS), YOU("You", Sign.YOU, At.YOU)
}

/** `.nv` */
@Composable
fun TabBar(now: Tab, onTab: (Tab) -> Unit) = Column(Modifier.background(colors.panel)) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(colors.line))
    Row(
        Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
            .padding(start = 8.dp, top = 8.dp, end = 8.dp, bottom = 2.dp).selectableGroup(),
    ) {
        for (tab in Tab.entries) {
            val isOn = tab == now
            Column(
                Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).selectable(isOn, role = Role.Tab) { onTab(tab) }.padding(top = 2.dp, bottom = 4.dp),
                Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally,
            ) {
                Box(Modifier.size(60.dp, 30.dp).clip(RoundedCornerShape(15.dp)).background(if (isOn) colors.violetGround else Color.Transparent), Alignment.Center) {
                    SignIcon(tab.sign, null, tint = if (isOn) colors.violetInk else colors.muted)
                }
                Text(
                    tab.label, color = if (isOn) colors.ink else colors.muted, maxLines = 1,
                    style = Type.tab.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Normal),
                )
            }
        }
    }
}

/** `.bar`: the name of a place, or the agent whose place it is. `onTitle`: a press on the words says more. */
@Composable
fun TopBar(
    title: String, waiting: Int, onBell: () -> Unit, agent: Agent? = null, under: String? = null, onBack: (() -> Unit)? = null, onTitle: (() -> Unit)? = null,
    beside: @Composable () -> Unit = { },
) = Row(Modifier.bar(onBack != null), Arrangement.spacedBy(if (onBack == null) 12.dp else 4.dp), Alignment.CenterVertically) {
    if (onBack != null) SignButton(Sign.BACK, "Back", onBack)
    if (agent != null) Face(agent, 38.dp)
    Column(
        Modifier.weight(1f)
            .then(if (onTitle == null) Modifier else Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "Who is here", role = Role.Button, onClick = onTitle).padding(horizontal = 6.dp)),
    ) {
        Text(
            title, Modifier.semantics { heading() }, style = if (under == null) Type.place else Type.agent,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (under != null) Text(under, color = colors.muted, style = Type.under, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    beside()
    Bell(waiting, onBell)
}

@Composable
internal fun Modifier.bar(hasBack: Boolean) = fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Top))
    // The number at the bell grows upwards with the letters, and has to stay clear of the edge.
    .heightIn(min = 64.dp).padding(start = if (hasBack) 8.dp else 16.dp, top = 10.dp + 24.dp * (LocalDensity.current.fontScale - 1).coerceIn(0f, 1f), end = 16.dp, bottom = 12.dp)

/** The bar of a page that lies over a place: the way back, what it is, and what goes with it. `isTight`: one line each, whatever they say. */
@Composable
fun PageBar(title: String, onBack: () -> Unit, sign: Sign = Sign.BACK, under: String? = null, isTight: Boolean = false, beside: @Composable () -> Unit = { }) =
    Row(Modifier.bar(hasBack = true), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        SignButton(sign, if (sign == Sign.BACK) "Back" else "Close", onBack)
        Column(Modifier.weight(1f)) {
            Text(title, Modifier.semantics { heading() }, style = Type.agent, maxLines = if (under == null || isTight) 1 else 2, overflow = TextOverflow.Ellipsis)
            if (under != null) Text(under, color = colors.muted, style = Type.under, maxLines = if (isTight) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
        }
        beside()
    }

/** `.bd`: what scrolls under the bar. */
@Composable
fun Body(scroll: ScrollState = rememberScrollState(), content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxSize().verticalScroll(scroll)
        .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))
        .padding(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 18.dp),
    content = content,
)

@Composable
fun ScrollingMiddle(padding: PaddingValues, gap: Dp, content: @Composable ColumnScope.() -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(padding),
        Arrangement.spacedBy(gap, Alignment.CenterVertically), Alignment.CenterHorizontally, content,
    )
}

/** `.sh`: a sheet over the place it belongs to. What lies under it is out of reach for the finger and for TalkBack. */
@Composable
fun UnderSheet(isUnder: Boolean, content: @Composable () -> Unit) =
    Box(if (isUnder) Modifier.clearAndSetSemantics { } else Modifier) { content() }

@Composable
fun Sheet(title: String, onClose: () -> Unit, scroll: ScrollState = rememberScrollState(), saysTitle: Boolean = true, content: @Composable ColumnScope.() -> Unit) = SheetFrame(title, onClose) {
    Column(Modifier.verticalScroll(scroll).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)).padding(InSheet)) {
        SheetTitle(title.takeIf { saysTitle })
        content()
    }
}

/** The same for something long: only what is seen of it is drawn. */
@Composable
fun LongSheet(title: String, onClose: () -> Unit, content: LazyListScope.() -> Unit) = SheetFrame(title, onClose) {
    LazyColumn(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)), contentPadding = InSheet) {
        item("title") { SheetTitle(title) }
        content()
    }
}

private val InSheet = PaddingValues(start = 16.dp, top = 10.dp, end = 16.dp, bottom = 26.dp)

@Composable
private fun SheetTitle(title: String?) = Column(Modifier.fillMaxWidth()) {
    Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = 14.dp).size(36.dp, 4.dp).alpha(.6f).clip(RoundedCornerShape(2.dp)).background(colors.muted))
    if (title != null) Text(title, Modifier.padding(start = 4.dp, bottom = 10.dp).semantics { heading() }, style = Type.sheet)
}

@Composable
private fun SheetFrame(title: String, onClose: () -> Unit, content: @Composable () -> Unit) = BoxWithConstraints(
    Modifier.fillMaxSize(), Alignment.BottomCenter,
) {
    Box(
        Modifier.fillMaxSize().background(Color(5, 6, 9, 140)).clickable(remember { MutableInteractionSource() }, null, onClick = onClose)
            .semantics { contentDescription = "Close" },
    )
    Box(
        Modifier.fillMaxWidth().heightIn(max = maxHeight * .86f).clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).background(colors.panel)
            // A press on the sheet itself isn't one beside it.
            .pointerInput(Unit) { detectTapGestures { } }
            .semantics { paneTitle = title; dismiss { onClose(); true } },
    ) { content() }
}
