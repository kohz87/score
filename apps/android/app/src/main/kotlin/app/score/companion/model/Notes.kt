package app.score.companion.model

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.score.companion.core.api.DeletedNotes
import app.score.companion.core.api.FoundNotes
import app.score.companion.core.api.Memory
import app.score.companion.core.api.NoteVersions
import app.score.companion.core.api.nameOf
import app.score.companion.core.net.Told
import app.score.companion.core.note.NoteDraft
import app.score.companion.core.note.cutTo
import app.score.companion.core.note.titleOf
import app.score.companion.core.talk.PASSING
import app.score.companion.core.talk.Share
import app.score.companion.core.task.Press
import app.score.companion.core.task.PressKeys
import java.util.UUID
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import app.score.companion.core.api.Notes as NoteList

/** The folder for what has no other one. */
const val INBOX = "Inbox"
private val PAGES = setOf(PageKind.KNOWLEDGE, PageKind.NOTE, PageKind.QUICK_NOTE, PageKind.MEMORY, PageKind.VERSIONS, PageKind.DELETED)

/** A note that was just deleted, for the way back. */
class JustDeleted(val path: String, val title: String, val commit: String)

/** Knowledge (decision 238): what stands on its pages, in memory only, and what is done to notes. What is written on them goes by `NoteSaving`. */
class Notes(private val phone: Phone, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val say: (String) -> Unit) {
    var reading: Reading? = null
        private set
    val pictures = NotePictures(scope, io, { phone.drafts.vault })
    val saving = NoteSaving(phone, scope, io, { pictures.bytesOf(it) }, say)
    private val api get() = reading?.api?.notes
    private val keys = PressKeys()

    var all by mutableStateOf<NoteList?>(null)
        private set
    /** What is wrong with reading them; null: nothing. */
    var trouble by mutableStateOf<String?>(null)
        private set
    /** Which folders stand open. They stay so until the app ends. */
    val open = mutableStateMapOf<String, Boolean>()
    /** What stands in the box to search in, and how far the list is moved: whoever comes back from a note finds both. */
    val words = TextFieldState()
    val place = LazyListState()
    /** The tag whose notes stand there. */
    var tag by mutableStateOf("")
    var found by mutableStateOf<Pair<String, FoundNotes>?>(null)
        private set
    var deleted by mutableStateOf<DeletedNotes?>(null)
        private set
    var versions by mutableStateOf<Pair<String, NoteVersions>?>(null)
        private set
    /** The text of one version. */
    var version by mutableStateOf<Pair<String, String>?>(null)
        private set
    /** Why the page on top couldn't be read: a note, versions, what was deleted. */
    val troubles = mutableStateMapOf<Page, String>()
    var gone by mutableStateOf<JustDeleted?>(null)
        private set
    /** Something is on its way that the person waits for. */
    val busy = mutableStateListOf<String>()
    private val coming = NoteComing(scope, phone, saving, io, busy, say)
    val adding: List<String> get() = coming.adding
    val remembered = Remembered(scope, keys, phone.drafts, { api }, say)
    private val jobs = Jobs(scope)

    private var shown: Page? = null
    private var isOnYou = false
    private var isStale = true
    private var listing: Job? = null
    private var searching: Job? = null
    private var opening: Job? = null
    private var starting: Job? = null

    /** Unlinking says how many go with it. */
    fun watch() {
        scope.launch { combine(phone.drafts.all, phone.drafts.cantRead) { all, cant -> all.count { !it.isSaved } to cant }.collect { (count, cant) -> state.update { it.copy(unsavedNotes = count, cantReadNotes = cant) } } }
    }

    fun begin(reading: Reading) {
        this.reading = reading
        pictures.reading = reading
        isStale = true
        starting?.cancel()
        starting = jobs.launch {
            while (true) {
                saving.begin(reading)
                remembered.reached()
                if (!phone.drafts.cantRead.value) break
                delay(AGAIN)
            }
        }
        show(isOnYou, shown)
    }

    /** What the person looks at: `page` of those under You, and only when nothing lies over it. */
    fun show(isOnYou: Boolean, page: Page?) {
        val before = shown
        this.isOnYou = isOnYou
        shown = page
        if (before?.kind == PageKind.MEMORY && before != page) { remembered.leave(); remembered.corrections.clear() }
        if (before?.kind == PageKind.KNOWLEDGE && page?.kind != PageKind.KNOWLEDGE) gone = null
        if (before != null && before != page) noteOf(before)?.takeIf { it !== page?.let(::noteOf) }?.let(saving::close)
        if (reading == null) return
        if (isOnYou && (page == null || page.kind in PAGES) && isStale) list()
        if (page != before || page?.kind == PageKind.NOTE) when (page?.kind) {
            PageKind.NOTE -> note(page)
            PageKind.QUICK_NOTE -> quick()
            PageKind.VERSIONS -> { note(page); older(page) }
            PageKind.DELETED -> bin(page)
            PageKind.MEMORY -> remembered.read(page.about)
            else -> Unit
        }
    }

    private fun noteOf(page: Page) = when (page.kind) { PageKind.NOTE, PageKind.VERSIONS -> saving.find(page.about); PageKind.QUICK_NOTE -> saving.quick; else -> null }

    /** `isWished`: the person pressed "Try again". */
    fun list(isWished: Boolean = false) {
        val api = api ?: return
        if (listing?.isActive == true && !isWished) return
        listing?.cancel()
        listing = jobs.launch {
            do {
                isStale = false
                when (val told = api.all()) {
                    is Told.Good -> { all = told.value; trouble = null }
                    is Told.Trouble -> { trouble = wordsOf(told); isStale = true; return@launch }
                }
                delay(NOT_OFTENER)
            } while (isStale && isOnYou)
        }
    }

    /** Score says that a note changed; null: any. */
    fun moved(path: String?) {
        isStale = true
        if (isOnYou && (shown == null || shown?.kind in PAGES)) list()
        val page = shown ?: return
        if (page.kind == PageKind.NOTE) saving.find(page.about)?.let { if (path == null || path in it.names) saving.refresh(it) }
        if (page.kind == PageKind.MEMORY) remembered.read(page.about)
    }

    fun reached() {
        saving.reached()
        remembered.reached()
        shown?.let(::noteOf)?.let(saving::refresh)
        if (trouble != null || all == null) { isStale = true; show(isOnYou, shown) }
    }

    // Finding

    fun search(words: String) {
        searching?.cancel()
        val asked = words.trim()
        if (asked.removePrefix("#").isEmpty()) { found = null; return }
        searching = jobs.launch {
            delay(TYPED)
            when (val told = api?.search(asked) ?: return@launch) {
                is Told.Good -> found = words.trim() to told.value
                is Told.Trouble -> say(wordsOf(told))
            }
        }
    }

    val folders: List<String> get() = all?.folders.orEmpty().filterNot(::isOfMemory)
    fun isOfMemory(path: String) = path == "Memory" || path.startsWith("Memory/")

    // A note

    private fun note(page: Page) {
        val known = saving.find(page.about)
        val isOld = known != null && !known.isAt(page.about)
        // Its own text stands there at once; Score is asked beside it.
        if (known != null && !isOld) { if (known.page == null) { saving.show(known); saving.refresh(known) }; troubles -= page; return }
        if (opening?.isActive == true && page !in troubles) opening?.cancel()
        opening = jobs.launch {
            troubles -= page
            // It had this name before. Another one may have it now; only when none has does the name lead to the moved one.
            if (isOld) saving.show(known)
            when (val told = api?.note(page.about) ?: return@launch) {
                is Told.Good -> if (shown == page) { known?.takeIf { isOld }?.let { it.names -= page.about; saving.close(it) }; saving.open(told.value) }
                is Told.Trouble -> if (!isOld) troubles[page] = if (told is Told.Refused && told.code == "not_found" && wordsOf(told) != OLDER) "This note was deleted or moved." else wordsOf(told)
            }
        }
    }

    fun again(page: Page) = when (page.kind) { PageKind.NOTE -> note(page); PageKind.VERSIONS -> older(page); PageKind.DELETED -> bin(page); PageKind.MEMORY -> remembered.read(page.about); else -> list(true) }

    /** A new note with this name, empty, on the page at once. Its name for that page. */
    fun create(title: String, folder: String = INBOX): String {
        val one = saving.add(NoteDraft(UUID.randomUUID().toString(), title = title.trim(), folder = folderFor(folder)))
        saving.show(one)
        saving.typed(one)
        return one.draft.id
    }

    /** The same without going there: for a link to a note that isn't there yet. */
    fun make(title: String) { create(title).let(saving::find)?.let(saving::close) }

    /** As it is written in this Score: "inbox" and "Inbox" are one folder there. */
    private fun folderFor(name: String) = folders.find { it.equals(name, ignoreCase = true) } ?: name

    /** The page "Quick note", with what was left on it. */
    fun quick(): WrittenNote = (saving.quick ?: saving.add(NoteDraft(UUID.randomUUID().toString(), folder = folderFor(INBOX), isOpen = true))).also(saving::show)
    fun folder(one: WrittenNote, folder: String) { one.draft = one.draft.copy(folder = folder); saving.typed(one) }

    /** False: nothing was written. */
    fun save(one: WrittenNote): Boolean {
        one.page?.hearAll()
        val draft = one.draft
        val first = draft.now.text.lineSequence().map { it.trim().trimStart('#', '-', '*', '>', ' ').removePrefix("[ ]").trim() }.firstOrNull { line -> line.any(Char::isLetterOrDigit) }
        val title = titleOf(draft.title.trim()).ifEmpty { first?.cutTo(60)?.trim().orEmpty() }.ifEmpty { if (draft.now.pictures.isEmpty()) "" else "Picture" }
        if (title.isEmpty()) { say("Write something first"); return false }
        one.draft = draft.copy(title = title, isOpen = false)
        // Said when it is so: by `settle`.
        one.tells = "Saved in ${draft.folder.ifEmpty { "the top folder" }}"
        saving.close(one)
        return true
    }

    fun put(one: WrittenNote, all: List<Picked>) = coming.put(one, all)
    fun take(share: Share, words: String, then: (String) -> Unit) = coming.take(share, words, folderFor(INBOX), then)

    // What a note can do. Pressed again after a lost answer it is the same press.

    private suspend fun <T> press(press: Press, ask: suspend (String) -> Told<T>): Told<T> {
        val going = keys.of(press)
        return ask(going.key).also { if (it is Told.Good || it is Told.Refused && it.code !in PASSING) keys.answered(going.press) }
    }

    private fun act(one: WrittenNote, what: suspend (NoteCallsNow, NoteDraft) -> Unit) {
        val api = api ?: return
        if (one.draft.id in busy) return
        busy += one.draft.id
        jobs.launch {
            try {
                saving.alone(one) { what(api, it) } ?: say("First what you wrote has to be in Score. It isn’t yet.")
            } finally {
                busy -= one.draft.id
            }
        }
    }

    private fun said(what: String, nowHidden: Boolean) = if (nowHidden) "$what. $NOW_HIDDEN" else what
    private fun unsure(told: Told.Trouble) = say(if (told is Told.NotReached) "Score didn’t answer. Look here again; pressed once more it still counts once." else wordsOf(told))

    fun move(one: WrittenNote, folder: String) = act(one) { api, draft ->
        val path = draft.path!!
        val to = (if (folder.isEmpty()) "" else "$folder/") + path.substringAfterLast('/')
        when (val told = press(Press(path, "move", draft.etag, to)) { api.move(it, path, draft.etag, to) }) {
            is Told.Good -> { saving.moved(one, told.value.path, told.value.etag); say(said("Moved to ${folder.ifEmpty { "the top folder" }}", told.value.nowHidden)); if (told.value.nowHidden) saving.refresh(one); isStale = true; list() }
            is Told.Refused -> say(if (told.code == "exists") "There is a note with this name in that folder." else wordsOf(told))
            is Told.Trouble -> unsure(told)
        }
    }

    fun tag(one: WrittenNote, add: List<String> = emptyList(), remove: List<String> = emptyList()) = act(one) { api, draft ->
        when (val told = api.tag(draft.path!!, add, remove)) {
            // The note has another etag now, and perhaps another text: it is read, not believed.
            is Told.Good -> saving.refresh(one)
            is Told.Trouble -> unsure(told)
        }
    }

    fun delete(one: WrittenNote, then: () -> Unit) = act(one) { api, draft ->
        val path = draft.path!!
        when (val told = press(Press(path, "delete", draft.etag)) { api.delete(it, path, draft.etag) }) {
            is Told.Good -> {
                one.page?.hearAll()
                gone = JustDeleted(path, one.title, told.value.commit)
                val isAll = one.draft.isSaved
                then()
                // What was written while Score deleted it isn't in what it keeps.
                if (isAll) saving.drop(one) else { saving.lost(one); say("The note was deleted. What you wrote meanwhile is kept on this phone.") }
                isStale = true
                list()
            }
            is Told.Trouble -> unsure(told)
        }
    }

    fun bringBack(path: String, commit: String, then: (String) -> Unit = { }) {
        val api = api ?: return
        if (commit in busy) return
        busy += commit
        jobs.launch {
            when (val told = press(Press(path, "bring back", commit)) { api.bringBack(it, path, commit) }) {
                is Told.Good -> { if (gone?.commit == commit) gone = null; deleted = null; say(said("“${nameOf(path)}” is back", told.value.nowHidden)); isStale = true; list(); shown?.takeIf { it.kind == PageKind.DELETED }?.let(::bin); then(told.value.path) }
                is Told.Refused -> say(if (told.code == "exists") "Another note has this name now. Rename that one first." else wordsOf(told))
                is Told.Trouble -> unsure(told)
            }
            busy -= commit
        }
    }

    private fun bin(page: Page) = read(page, { it.deleted() }) { deleted = it }
    private fun older(page: Page) { if (versions?.first != page.about) versions = null; version = null; read(page, { it.versions(pathOf(page)) }) { versions = page.about to it } }
    private fun pathOf(page: Page) = saving.find(page.about)?.draft?.path ?: page.about

    fun look(page: Page, commit: String) {
        val api = api ?: return
        version = null
        jobs.launch {
            when (val told = api.version(pathOf(page), commit)) {
                is Told.Good -> if (shown == page) version = commit to told.value.text
                // Forgetting makes the history anew, and then its versions have other names.
                is Told.Refused -> { say(if (told.code == "not_found") "The versions changed meanwhile. Look at the list again." else wordsOf(told)); older(page) }
                is Told.Trouble -> say(wordsOf(told))
            }
        }
    }
    fun closeVersion() { version = null }

    private fun <T> read(page: Page, ask: suspend (NoteCallsNow) -> Told<T>, then: (T) -> Unit) {
        val api = api ?: return
        troubles -= page
        jobs.launch { when (val told = ask(api)) { is Told.Good -> then(told.value); is Told.Trouble -> troubles[page] = wordsOf(told) } }
    }

    fun restore(one: WrittenNote, commit: String, then: () -> Unit) = act(one) { api, draft ->
        val path = draft.path!!
        when (val told = press(Press(path, "restore", draft.etag, commit)) { api.restore(it, path, draft.etag, commit) }) {
            is Told.Good -> { saving.refresh(one); say(said("This version is the note again" + when (told.value.isKept) { true -> ". The one before it stays in Older versions"; false -> ". Score couldn’t keep the one before it"; null -> "" }, told.value.nowHidden)); then() }
            is Told.Trouble -> unsure(told)
        }
    }

    fun leave() {
        starting?.cancel()
        listing?.cancel()
        searching?.cancel()
        remembered.leave()
        saving.leave()
    }

    /** Unlinked or removed: all of it goes, also what waits. */
    suspend fun forget() {
        leave()
        // Nothing goes on that would write down again what is deleted here.
        coming.forget()
        jobs.end()
        remembered.forget()
        reading = null
        all = null
        trouble = null
        found = null
        deleted = null
        versions = null
        version = null
        gone = null
        tag = ""
        shown = null
        isStale = true
        open.clear()
        words.clearText()
        troubles.clear()
        busy.clear()
        pictures.forget()
        saving.forget()
    }

    private companion object {
        val TYPED = 250.milliseconds
        val NOT_OFTENER = 2.seconds
        val AGAIN = 10.seconds
    }
}

private typealias NoteCallsNow = app.score.companion.core.api.NoteCalls
