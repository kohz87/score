package app.score.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.score.companion.core.api.lineOf
import app.score.companion.core.words.addressOf
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside

private val Rows = PaddingValues(horizontal = 16.dp, vertical = 4.dp)

/** The plus beside the box. The limits stand here, before anything is picked. */
@Composable
fun AddSheet(key: ChatKey, isHome: Boolean, presses: ChatPresses, nav: Nav) = Sheet("Add", nav::close) {
    @Composable
    fun line(sign: Sign, title: String, under: String, isLast: Boolean = false, onClick: () -> Unit) = ListRow(isLast, Modifier.clickable(role = Role.Button, onClick = onClick)) {
        SignIcon(sign, null)
        TwoLines(title, under)
    }
    Card(padding = Rows) {
        line(Sign.PHOTO, "Photos", "The place where they were taken is removed") { nav.close(); presses.pickPhotos(key) }
        line(Sign.CAMERA, "Take a picture", "It isn’t kept on this phone") { nav.over(SheetKind.CAMERA) }
        line(Sign.FILE, "A file", "PDF, Word, Excel, text, Markdown, CSV, JSON or HTML", isLast = true) { nav.close(); presses.pickFiles(key) }
    }
    Quiet("Up to 10 for one message, each up to 25 MB.", Modifier.padding(start = 4.dp, top = 10.dp))
    if (isHome) {
        Section("Somebody else")
        Card(padding = Rows) { line(Sign.CHAT, "To another agent or room", "Opens that chat", isLast = true) { nav.over(SheetKind.TO) } }
    }
}

@Composable
fun ToSheet(inside: Inside, nav: Nav) = Sheet("Write to", nav::close) {
    val main = inside.home?.main?.chatId
    val chats = inside.chats.orEmpty().filter { !it.archived && it.id != main }.sortedBy { it.kind == "agent" }
    if (chats.isEmpty()) Empty("There is nobody else yet.")
    else Card(padding = Rows) {
        chats.forEachIndexed { n, chat ->
            val agent = inside.agents[chat.agentId]
            ListRow(n == chats.lastIndex, Modifier.clickable(role = Role.Button) { nav.chat(ChatKey(chat.id)) }) {
                Face(agent ?: membersOf(chat, inside).firstOrNull(), 30.dp)
                TwoLines(lineOf(agent?.name ?: chat.name), agent?.role?.let(::lineOf) ?: membersOf(chat, inside).joinToString(", ", transform = ::nameOf).ifEmpty { null }, oneLine = true)
            }
        }
    }
}

@Composable
fun MembersSheet(chatId: String, inside: Inside, nav: Nav) = Sheet("Who is here", nav::close) {
    val members = membersOf(inside.chats?.find { it.id == chatId }, inside)
    if (members.isEmpty()) return@Sheet Empty("No agent is in this room.")
    Card(padding = Rows) {
        members.forEachIndexed { n, agent ->
            ListRow(n == members.lastIndex) {
                Face(agent, 30.dp)
                TwoLines(nameOf(agent), lineOf(agent.role))
                Quiet(stateOf(agent))
            }
        }
    }
}

/** A link says where it leads before the phone goes there. The computer's name stands alone, for that is what counts. */
@Composable
fun LinkSheet(address: String, presses: ChatPresses, onClose: () -> Unit) = Sheet("Open this link?", onClose) {
    val url = addressOf(address)
    Card {
        Text(url?.host ?: "This isn’t a web address", style = Type.card)
        SelectionContainer { Text(address, Modifier.padding(top = 6.dp), color = colors.muted, style = Type.muted.copy(fontFamily = FontFamily.Monospace)) }
    }
    if (url?.isHttps == false) Quiet("This page isn’t encrypted: others on the way can read it.", Modifier.padding(start = 4.dp, top = 10.dp))
    Row(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp)) {
        Button("Stay here", onClose, Modifier.weight(1f))
        if (url != null) Button("Open", { onClose(); presses.browse(address) }, Modifier.weight(1f), ButtonLook.INK)
    }
}
