package app.score.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.Message
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.lineOf
import app.score.companion.core.net.Place
import app.score.companion.core.told.Ledger
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.FileAt
import app.score.companion.model.Inside
import app.score.companion.model.Outcome
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.detailsOf
import app.score.companion.model.notReached
import app.score.companion.model.noticeIdOf
import app.score.companion.ui.note.DeletedPage
import app.score.companion.ui.note.KnowledgePlace
import app.score.companion.ui.note.MemoryPage
import app.score.companion.ui.note.NotePage
import app.score.companion.ui.note.NoteSheets
import app.score.companion.ui.note.QuickNotePage
import app.score.companion.ui.note.VersionsPage
import app.score.companion.ui.screen.ScreenPage
import app.score.companion.ui.screen.ScreensPlace
import app.score.companion.ui.screen.StopSheet
import app.score.companion.ui.screen.WideScreen
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** The four places and the chats, the bar under them and the sheets over them. Back closes a sheet, then the chat, then the pages under You, then goes Home, then leaves the app. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Places(inside: Inside, presses: Presses, now: LocalDateTime, nav: Nav) {
    LaunchedEffect(nav.shown) { presses.show(nav.shown) }
    // What came from another app lies on top. Behind another sheet it would seem lost.
    LaunchedEffect(inside.share?.id) { if (inside.share != null) nav.over(SheetKind.SHARE) }
    LaunchedEffect(inside.share, nav.sheet) { if (inside.share != null && nav.sheet == null) nav.over(SheetKind.SHARE) }
    Coming(inside, presses, nav)
    val (chat, task) = nav.chat to nav.task
    val board = remember { Board() }
    Box(Modifier.fillMaxSize()) {
        UnderSheet(nav.sheet != null) {
            Column(Modifier.fillMaxSize()) {
                Column(Modifier.weight(1f)) {
                    val screen = nav.screen
                    when {
                        screen != null -> key(screen) { if (nav.isWide) WideScreen(screen, inside, presses, nav) else ScreenPage(screen, inside, presses, nav) }
                        nav.isNew -> NewTaskPage(inside, presses, nav, now)
                        task != null -> key(task) { TaskPage(task, inside, presses, nav, now) }
                        // Each chat begins at its own end.
                        chat != null -> key(chat) { ChatScreen(chat, inside, presses, nav) }
                        nav.tab == Tab.HOME -> HomePlace(inside, presses, nav, now)
                        nav.tab == Tab.CHATS -> ChatsPlace(inside, presses, now, nav::over, nav::chat)
                        nav.tab == Tab.TASKS -> TasksPlace(inside, presses, now, nav, board)
                        else -> UnderYou(nav.page, inside, presses, nav, now)
                    }
                }
                // The keyboard takes its room.
                if (nav.hasTabs) if (WindowInsets.isImeVisible) Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.safeDrawing)) else TabBar(nav.tab, nav::go)
            }
        }
        Over(inside, presses, now, nav, board)
        Banner(inside, presses, nav)
        inside.notice?.let { Notice(it, Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)).padding(bottom = 80.dp)) }
    }
    // That sheet has a Back of its own.
    BackHandler(nav.canGoBack && nav.sheet != SheetKind.SHARE, nav::back)
}

@Composable
private fun UnderYou(page: Page?, inside: Inside, presses: Presses, nav: Nav, now: LocalDateTime) = when (page?.kind) {
    null -> YouPlace(inside, presses, nav)
    PageKind.THIS_PHONE -> PhonePage(inside, presses, nav::back, nav::over)
    PageKind.SCREENS -> ScreensPlace(inside, presses, nav, now)
    PageKind.REPORTS -> ReportsPage(page.about, inside, presses, nav, now)
    PageKind.AGENTS -> AgentsPage(inside, presses, nav)
    PageKind.AGENT -> key(page.about) { AgentPage(page.about, inside, presses, nav) }
    PageKind.MODEL -> ModelPage(page.about, inside, presses, nav)
    PageKind.KNOWLEDGE -> KnowledgePlace(inside, presses, nav, now)
    PageKind.NOTE -> NotePage(page.about, inside, presses, nav, now)
    PageKind.QUICK_NOTE -> QuickNotePage(inside, presses, nav)
    PageKind.MEMORY -> key(page.about) { MemoryPage(page.about, inside, presses, nav) }
    PageKind.VERSIONS -> VersionsPage(page.about, inside, presses, nav, now)
    PageKind.DELETED -> DeletedPage(inside, presses, nav, now)
}

/** In by a notification: to its card, its chat or its result. One that was answered meanwhile says so. */
@Composable
private fun Coming(inside: Inside, presses: Presses, nav: Nav) {
    val came = inside.cameFor ?: return
    val waits = came.kind == Ledger.WAITS
    LaunchedEffect(came) {
        when {
            waits -> nav.over(SheetKind.NEEDS)
            came.about.what == "chat" -> nav.chat(ChatKey(came.about.id))
            came.about.what == "task" -> nav.task(came.about.id)
        }
        // A card is there when the sheet has shown it.
        if (!waits) presses.arrived()
    }
    val isOver = waits && inside.waitingAt?.isBefore(came.at) == false && inside.waiting.none { noticeIdOf(it) == came.id }
    LaunchedEffect(came, isOver) {
        if (isOver) {
            presses.say("This was answered already.")
            presses.arrived()
        }
    }
}

@Composable
private fun Over(inside: Inside, presses: Presses, now: LocalDateTime, nav: Nav, board: Board) {
    val chat = nav.chat ?: inside.mainChat
    when (nav.sheet) {
        SheetKind.NEEDS -> NeedsSheet(inside, presses, now, nav)
        SheetKind.TELL -> TellSheet(inside, presses, nav::close)
        SheetKind.QUIET -> QuietSheet(inside, presses, nav::close)
        SheetKind.LOCK -> LockSheet(inside, presses, nav::close)
        SheetKind.UNLINK -> UnlinkSheet(presses, inside, nav::close)
        SheetKind.AGAIN -> LinkAgainSheet(presses, inside, nav::close)
        SheetKind.ADD -> if (chat != null) AddSheet(chat, nav.chat == null, presses, nav)
        SheetKind.TO -> ToSheet(inside, nav)
        SheetKind.MEMBERS -> if (chat != null) MembersSheet(chat.chatId, inside, nav)
        SheetKind.LINK -> LinkSheet(nav.about, presses, nav::close)
        SheetKind.CAMERA -> if (chat != null) TakePicture({ presses.took(chat, it); nav.close() }, nav::close)
        SheetKind.PICTURE -> fileAt(chat, nav, inside)?.let { PictureView(it, presses, nav::close) }
        SheetKind.PAPER -> fileAt(chat, nav, inside)?.let { PaperView(it, presses, nav::close) }
        SheetKind.DRAWN -> nav.drawn?.let { DrawnPage(it, nav.drawnFrom, presses, nav::close) }
        SheetKind.ONLY -> OnlySheet(inside, board, nav::close)
        SheetKind.SHARE -> ShareSheet(inside, presses, nav)
        SheetKind.UPDATE -> UpdateSheet(inside, presses, nav::close)
        SheetKind.LICENCES -> LicencesSheet(nav::close)
        SheetKind.STOP -> StopSheet(inside, presses, nav)
        SheetKind.PAUSE_ALL -> PauseAllSheet(presses, nav::close)
        SheetKind.WHO, SheetKind.GIVE, SheetKind.WHEN, SheetKind.WORDS, SheetKind.SURE -> TaskSheets(inside, presses, nav, now)
        null -> Unit
        else -> NoteSheets(checkNotNull(nav.sheet), inside, presses, nav)
    }
}

private fun fileAt(chat: ChatKey?, nav: Nav, inside: Inside): FileAt? {
    val about = nav.about.split('\n').takeIf { it.size in 2..3 } ?: return null
    val (messageId, n) = about
    val isNamed = about.size == 3
    fun Message.file(): FilePart? = if (!isNamed) parts.filterIsInstance<FilePart>().find { "${it.n}" == n }
        else parts.filterIsInstance<TextPart>().flatMap { it.drawn }.find { "${it.n}" == n }?.let { FilePart(it.n, lineOf(it.words, 200).ifEmpty { "Picture" }) }
    fun of(file: FileAt) = file.copy(isNamed = isNamed)
    val task = (inside.outcome as? Outcome.There)?.task?.takeIf { it.id == nav.task }
    if (task != null) return task.result?.takeIf { it.id == messageId }?.file()?.let { of(FileAt(task.chatId.orEmpty(), messageId, it, task.asksFilesByTask())) }
    return chat?.let { inside.talks[it] }?.items?.find { it.id == messageId }?.file()?.let { of(FileAt(chat.chatId, messageId, it)) }
}

fun clock(at: Instant): String = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault()).format(at)

/** Over each list: nothing when Score is there, else what is wrong and what to do. The list under it is the last one that was read. */
@Composable
fun ConnectionStrip(inside: Inside, presses: Presses, onLinkAgain: () -> Unit) {
    if (inside.cantReadLetters) Trouble(
        "This phone can’t read what you wrote", "Messages that wait, and what stood in the boxes, can’t be read now. Nothing was deleted, and it tries again by itself.",
    ) {
        Button("Try again", presses::again, Modifier.weight(1f))
    }
    val read = inside.readAt?.let { " This is from ${clock(it)}." }.orEmpty()
    when (val connection = inside.connection) {
        is Connection.Here -> if (connection.place == Place.OUTSIDE) Row(Modifier.padding(start = 4.dp, bottom = 12.dp)) { Chip("Away from home") }
        Connection.Connecting -> if (inside.readAt == null) Trouble("Connecting to your Score", "At home first, then from outside.", waits = false)
        is Connection.NotReached -> Trouble(
            "Score wasn’t reached", "${notReached(connection.failure)}$read Next try at ${clock(connection.nextTry)}.", detailsOf(connection.failure),
        ) {
            Button("Try now", presses::again, Modifier.weight(1f))
        }
        Connection.ShutOut -> Trouble(
            "Score doesn’t let this phone in",
            "It was removed there, or the door for the app is shut. Look in Score: Settings › Devices.$read",
        ) {
            Button("Try again", presses::again, Modifier.weight(1f))
            Button("Link again", onLinkAgain, Modifier.weight(1f), ButtonLook.YOU)
        }
        is Connection.Trouble -> Trouble("Something didn’t work", connection.sentence + read) {
            Button("Try again", presses::again, Modifier.weight(1f))
        }
    }
}

@Composable
private fun Trouble(title: String, words: String, details: String? = null, waits: Boolean = true, buttons: (@Composable RowScope.() -> Unit)? = null) =
    Card(Modifier.padding(bottom = 12.dp).semantics { liveRegion = LiveRegionMode.Polite }, waits) {
        Text(title, style = Type.card)
        Text(words, Modifier.padding(top = 4.dp), color = colors.muted, style = Type.muted)
        Details(details)
        if (buttons != null) Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp), content = buttons)
    }

/** A place that was read and is empty says so; one that wasn't read says nothing. */
@Composable
fun Empty(words: String) = Text(words, Modifier.padding(horizontal = 4.dp, vertical = 12.dp), color = colors.muted, style = Type.body)
