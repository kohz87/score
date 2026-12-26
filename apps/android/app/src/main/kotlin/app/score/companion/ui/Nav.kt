package app.score.companion.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import app.score.companion.model.ChatKey
import app.score.companion.model.Shown

/** What may lie over a place. `about` names what a sheet is about: an address, a task. */
enum class SheetKind { NEEDS, QUIET, LOCK, UNLINK, AGAIN, ADD, TO, MEMBERS, LINK, RESULT, CAMERA, PICTURE, TELL }

/** Where the person is. It outlives the lock, so that they are there again after it. */
@Stable
class Nav(tab: Tab = Tab.HOME, chat: ChatKey? = null, sheet: SheetKind? = null, about: String = "") {
    var tab by mutableStateOf(tab)
        private set
    var chat by mutableStateOf(chat)
        private set
    var sheet by mutableStateOf(sheet)
        private set
    var about by mutableStateOf(about)
        private set

    val shown: Shown get() = Shown(tab.at, chat)

    fun go(to: Tab) {
        tab = to
        chat = null
        close()
    }

    fun chat(key: ChatKey) {
        // Back leads to the list, as if the person had come from there.
        if (tab == Tab.TASKS || tab == Tab.YOU) tab = Tab.CHATS
        chat = key
        close()
    }

    fun over(kind: SheetKind) = over(kind, "")

    fun over(kind: SheetKind, about: String) {
        sheet = kind
        this.about = about
    }

    fun close() {
        sheet = null
        about = ""
    }

    val canGoBack get() = sheet != null || chat != null || tab != Tab.HOME

    /** Closes what lies on top, then the chat, then goes Home. */
    fun back() = when {
        sheet != null -> close()
        chat != null -> chat = null
        else -> tab = Tab.HOME
    }

    fun reset() = go(Tab.HOME)

    companion object {
        // Not what lies over the place: after the end of the app nobody knows what it was about.
        val saver = listSaver<Nav, String?>({ listOf(it.tab.name, it.chat?.chatId, it.chat?.topicId) }) { (tab, chat, topic) ->
            Nav(Tab.valueOf(checkNotNull(tab)), chat?.let { ChatKey(it, topic) })
        }
    }
}
