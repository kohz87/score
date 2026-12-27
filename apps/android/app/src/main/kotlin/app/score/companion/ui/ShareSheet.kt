package app.score.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.Agent
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.textOf
import app.score.companion.core.keep.Way
import app.score.companion.core.talk.LONGEST_SHARED
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.words.addressOf
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import app.score.companion.model.LONGEST_MESSAGE
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.SharedTo
import app.score.companion.voice.rememberDictation
import kotlinx.coroutines.delay

/** Where something can go: the main agent first, then the agents, then the rooms. */
class Destination(val to: ShareTo, val name: String, val face: Agent?)

fun destinations(inside: Inside): List<Destination> {
    val main = inside.home?.main
    val first = main?.let { Destination(ShareTo(it.chatId, it.topicId, home = true), inside.agents[it.agentId]?.let(::nameOf) ?: "your main agent", inside.agents[it.agentId]) }
    val others = inside.chats.orEmpty().filter { !it.archived && it.id != main?.chatId }.sortedBy { it.kind != "agent" }.map { chat ->
        val agent = inside.agents[chat.agentId]
        Destination(ShareTo(chat.id), lineOf(agent?.name ?: chat.name, 80), agent ?: membersOf(chat, inside).firstOrNull())
    }
    return listOfNotNull(first) + others
}

/** What another app handed over stands here until the person sends it or lets it go. Nothing of it has left the phone. */
@Composable
fun ShareSheet(inside: Inside, presses: Presses, nav: Nav) {
    val share = inside.share
    val sent = inside.sharedTo
    val close = {
        nav.close()
        if (share != null && share.id != sent?.key) presses.dropShare(share) else presses.closeShare()
    }
    // Leaving it is an answer too: it isn't sent.
    BackHandler(onBack = close)
    // Gone another way, as to the page of a new task.
    LaunchedEffect(share == null && sent == null) { if (share == null && sent == null) nav.close() }
    Sheet("Share to Score", close) {
        when {
            sent != null -> Gone(sent, inside, presses, nav)
            share != null -> Chosen(share, inside, presses, nav)
        }
    }
}

@Composable
private fun Chosen(share: Share, inside: Inside, presses: Presses, nav: Nav) = Column(Modifier.imePadding()) {
    val box = presses.share
    val dictation = rememberDictation()
    Thing(share)
    share.note?.let { Text(textOf(it, 1_000), Modifier.padding(start = 4.dp, top = 8.dp), color = colors.bad, style = Type.muted) }
    val all = destinations(inside)
    var isTask by rememberSaveable(share.id) { mutableStateOf(false) }
    var isNote by rememberSaveable(share.id) { mutableStateOf(false) }
    val isMaking = share.id in presses.notes.busy
    val to = if (box.to == null) all.firstOrNull()?.takeIf { it.to.home } else all.find { it.to == box.to }
    Column(Modifier.padding(top = 12.dp, bottom = 12.dp)) {
        Choices {
            for (one in all) Choice(one.name, !isTask && !isNote && one === to, { isTask = false; isNote = false; box.to = one.to }) { Face(one.face, 24.dp) }
            if (share.files.isEmpty()) Choice("New task", isTask, { isTask = true; isNote = false }) { SignIcon(Sign.TASKS, null) }
            if (share.files.all { it.isPicture }) Choice("New note", isNote, { isNote = true; isTask = false }) { SignIcon(Sign.BOOK, null) }
        }
        val quiet = when {
            isNote -> "It becomes a note in your Inbox."
            all.isEmpty() -> "Score wasn’t reached yet, so this phone doesn’t know your chats. What you shared stays here until you send it or close this."
            isTask -> "It starts nothing. You see the task first, and it begins only when you start it."
            share.files.isNotEmpty() -> "A task takes words only, so files go to a chat."
            else -> null
        }
        if (quiet != null) Quiet(quiet, Modifier.padding(start = 4.dp, top = 10.dp))
    }
    SpokenField(box.words, "What should happen with it?", dictation)
    Heard(dictation)
    val own = box.words.text
    val isLong = !isNote && own.length > LONGEST_MESSAGE / 3 && own.toString().encodeToByteArray().size > LONGEST_MESSAGE
    if (isLong) Quiet("Too long for one message", Modifier.padding(start = 4.dp, top = 8.dp))
    // Another app can put a new thing in the place of this one at any moment, also under a finger that is on its way.
    var isCalm by remember(share.id) { mutableStateOf(false) }
    LaunchedEffect(share.id) {
        delay(CALM_MS)
        isCalm = true
    }
    val words = if (isMaking) "One moment…" else if (isNote) "Make a note of it" else if (isTask) "Go on to the task" else to?.let { "Send to ${it.name}" } ?: "Choose where it goes"
    Button(words, {
        dictation?.stop()
        if (isNote) presses.shareToNote(share) { nav.page(Page(PageKind.NOTE, it)) }
        else if (isTask) presses.shareToTask(share) { nav.write() } else if (to != null) presses.sendShare(share, to.to, to.name)
    }, Modifier.fillMaxWidth().padding(top = 14.dp), ButtonLook.INK, isOn = isCalm && !isLong && !isMaking && (isTask || isNote || to != null))
}

/** Long enough to see that it changed. */
const val CALM_MS = 700L

/** All of what would be sent can be read here, first in a line. */
@Composable
private fun Thing(share: Share) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    if (share.text.isNotEmpty()) {
        var isOpen by rememberSaveable(share.id) { mutableStateOf(false) }
        val whole = textOf(share.text, LONGEST_SHARED)
        val title = lineOf(share.text.lineSequence().first { it.isNotBlank() }, 200)
        val host = remember(share.text) { Regex("https?://\\S+").find(share.text)?.let { addressOf(it.value)?.host } }
        Card(padding = ThingPadding) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                SignIcon(Sign.FILE, null)
                TwoLines(title, host ?: things(whole.length, "letter", "letters"), oneLine = true)
            }
            if (whole != title) Small(if (isOpen) "Show less" else "Read all of it", { isOpen = !isOpen })
            if (isOpen) SelectionContainer { Text(whole, Modifier.padding(bottom = 6.dp), color = colors.soft, style = Type.muted) }
        }
    }
    if (share.files.isNotEmpty()) Card(padding = PaddingValues(horizontal = 14.dp, vertical = 4.dp)) {
        share.files.forEachIndexed { n, file ->
            ListRow(n == share.files.lastIndex) {
                SignIcon(if (file.isPicture) Sign.PHOTO else Sign.FILE, null)
                TwoLines(lineOf(file.name), sizeOf(file.size))
            }
        }
    }
}

private val ThingPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)

/** Pressed. Whether Score has it stands here too, for without a network it waits. */
@Composable
private fun Gone(sent: SharedTo, inside: Inside, presses: Presses, nav: Nav) {
    val letter = inside.letters.find { it.key == sent.key }
    val isThere = inside.share?.id != sent.key && letter == null || inside.sent.values.any { it.key == sent.key }
    Card(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        val settings = inside.device?.settings
        when {
            isThere -> {
                Chip("Sent to ${sent.name}", Tone.OK)
                val isTold = settings?.messages == true && inside.way != null && inside.way != Way.NOT && inside.tell.mayShow
                Text(if (isTold) "You get a notification when there is an answer." else "The answer comes in that chat.", Modifier.padding(top = 10.dp), style = Type.body)
            }
            letter?.refused != null -> Text(letter.refused.orEmpty(), color = colors.bad, style = Type.body)
            else -> {
                Chip("On its way to ${sent.name}")
                Text("It goes as soon as Score is reached. You can close this.", Modifier.padding(top = 10.dp), style = Type.body)
            }
        }
    }
    Button("Open the chat", {
        presses.closeShare()
        if (sent.to.home) nav.go(Tab.HOME) else nav.chat(ChatKey(sent.to.chatId, sent.to.topicId))
    }, Modifier.fillMaxWidth().padding(top = 12.dp))
}
