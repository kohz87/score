package app.score.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.net.Place
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.detailsOf
import app.score.companion.model.notReached
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

enum class SheetKind { NEEDS, QUIET, LOCK, UNLINK }

/** The four places, the bar under them and the sheets over them. Back closes a sheet, then goes Home, then leaves the app. */
@Composable
fun Places(inside: Inside, presses: Presses, now: LocalDateTime, firstTab: Tab = Tab.HOME, firstSheet: SheetKind? = null) {
    var tab by rememberSaveable { mutableStateOf(firstTab) }
    var sheet by rememberSaveable { mutableStateOf(firstSheet) }
    val close = { sheet = null }
    Box(Modifier.fillMaxSize()) {
        UnderSheet(sheet != null) {
            Column(Modifier.fillMaxSize()) {
                val bell = { sheet = SheetKind.NEEDS }
                Column(Modifier.weight(1f)) {
                    // A later part replaces one of these with its own screen; the rest of the shell stays.
                    when (tab) {
                        Tab.HOME -> HomePlace(inside, presses, bell, now) { tab = Tab.TASKS }
                        Tab.CHATS -> ChatsPlace(inside, presses, bell)
                        Tab.TASKS -> TasksPlace(inside, presses, bell)
                        Tab.YOU -> YouPlace(inside, presses, bell) { sheet = it }
                    }
                }
                TabBar(tab) { tab = it }
            }
        }
        inside.notice?.let { Notice(it, Modifier.align(Alignment.BottomCenter).padding(bottom = 80.dp)) }
        when (sheet) {
            SheetKind.NEEDS -> NeedsSheet(inside, close)
            SheetKind.QUIET -> QuietSheet(inside, presses, close)
            SheetKind.LOCK -> LockSheet(inside, presses, close)
            SheetKind.UNLINK -> UnlinkSheet(presses, close)
            null -> Unit
        }
    }
    BackHandler(tab != Tab.HOME) { tab = Tab.HOME }
    BackHandler(sheet != null, close)
}

fun clock(at: Instant): String = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault()).format(at)

/** Over each list: nothing when Score is there, else what is wrong and what to do. The list under it is the last one that was read. */
@Composable
fun ConnectionStrip(inside: Inside, presses: Presses) {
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
            Button("Link again", presses::linkAgain, Modifier.weight(1f), ButtonLook.YOU)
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
