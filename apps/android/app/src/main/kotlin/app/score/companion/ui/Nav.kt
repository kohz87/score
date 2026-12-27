package app.score.companion.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import app.score.companion.model.ChatKey
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Shown

/** What may lie over a place. `about` names what a sheet is about: an address, a task. */
enum class SheetKind { NEEDS, QUIET, LOCK, UNLINK, AGAIN, ADD, TO, MEMBERS, LINK, CAMERA, PICTURE, PAPER, TELL, WHO, GIVE, WHEN, WORDS, SURE, ONLY, SHARE, UPDATE, LICENCES, PAUSE_ALL }

/** Where the person is. It outlives the lock, so that they are there again after it. */
@Stable
class Nav(tab: Tab = Tab.HOME, chat: ChatKey? = null, sheet: SheetKind? = null, about: String = "", task: String? = null, isNew: Boolean = false, page: Page? = null) {
    var tab by mutableStateOf(tab)
        private set
    var chat by mutableStateOf(chat)
        private set
    var sheet by mutableStateOf(sheet)
        private set
    var about by mutableStateOf(about)
        private set

    /** The task whose page lies over the place, and over the chat that led there. */
    var task by mutableStateOf(task)
        private set
    /** The page "New task" does. */
    var isNew by mutableStateOf(isNew)
        private set


    /** The page under You. A task or a chat that it leads to lies over it, and Back leads to it again. */
    var page by mutableStateOf(page)
        private set

    val shown: Shown get() = Shown(tab.at, chat, task, page)

    /** The bar at the bottom stands on the four places, and on what lies right under You. */
    val hasTabs: Boolean get() = chat == null && task == null && !isNew && page?.above == null

    fun go(to: Tab) {
        tab = to
        chat = null
        page = null
        leavePages()
    }

    private fun leavePages() {
        task = null
        isNew = false
        close()
    }

    fun page(to: Page) {
        tab = Tab.YOU
        chat = null
        leavePages()
        page = to
    }

    /** From a line of Reports: Back leads there again. */
    fun chatOfPage(key: ChatKey) {
        leavePages()
        chat = key
    }

    fun task(id: String) {
        leavePages()
        task = id
    }

    fun write() {
        leavePages()
        isNew = true
    }

    fun chat(key: ChatKey) {
        // Back leads to the list, as if the person had come from there.
        if (tab == Tab.TASKS || tab == Tab.YOU) tab = Tab.CHATS
        chat = key
        page = null
        leavePages()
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

    val canGoBack get() = sheet != null || isNew || task != null || chat != null || tab != Tab.HOME

    /** Closes what lies on top, then the page, then the chat, then the pages under You one by one, then goes Home. */
    fun back() = when {
        sheet != null -> close()
        isNew -> isNew = false
        task != null -> task = null
        chat != null -> chat = null
        page != null -> page = page?.above
        else -> tab = Tab.HOME
    }

    fun reset() = go(Tab.HOME)

    companion object {
        // Not what lies over the place: after the end of the app nobody knows what it was about.
        val saver = listSaver<Nav, String?>({ listOf(it.tab.name, it.chat?.chatId, it.chat?.topicId, it.task, "new".takeIf { _ -> it.isNew }, it.page?.kind?.name, it.page?.about) }) { all ->
            val (tab, chat, topic, task, new) = all
            Nav(Tab.valueOf(checkNotNull(tab)), chat?.let { ChatKey(it, topic) }, task = task, isNew = new != null, page = all[5]?.let { Page(PageKind.valueOf(it), all[6].orEmpty()) })
        }
    }
}
