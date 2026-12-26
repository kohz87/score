package app.score.companion.core.talk

import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.task.Making
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskForm
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * What the person wrote and Score doesn't have: messages that wait, and what stands in the boxes. Each message is stored before anything
 * is sent, and goes only when Score has answered, so it survives the end of the app. Until the store was read, it is shut: nothing is
 * added, written or deleted. `Sending` takes the messages to Score.
 */
class Outbox(private val file: SealedFile, private val vault: Vault, now: () -> Long, private val io: CoroutineDispatcher) {
    private var kept = Kept()
    /** False: not read yet, or it couldn't be. */
    var isOpen = false
        private set
    /** Score has something that the phone couldn't take off its disk: it is written at the next chance. */
    private var isBehind = false
    private val _letters = MutableStateFlow<List<Letter>>(emptyList())
    private val _cantRead = MutableStateFlow(false)
    val letters: StateFlow<List<Letter>> = _letters.asStateFlow()

    /** Something waits, or may, and this phone can't read it now. Nothing of it was touched. */
    val cantRead: StateFlow<Boolean> = _cantRead.asStateFlow()
    val notes: List<Note> get() = kept.notes
    val answers: Map<String, String> get() = kept.answers
    val comments: List<Comment> get() = kept.comments

    private val _tasks = MutableStateFlow<List<NewTask>>(emptyList())
    /** New tasks that Score doesn't have yet, the oldest first. */
    val tasks: StateFlow<List<NewTask>> = _tasks.asStateFlow()
    val form: TaskForm? get() = kept.form

    private val _share = MutableStateFlow<Share?>(null)
    /** What another app handed over, until the person sends it or lets it go. */
    val share: StateFlow<Share?> = _share.asStateFlow()
    val making = Making(this, now)

    /** Around each change, with its writing to the phone. Nothing is sent under it. */
    private val changing = Mutex()
    val sending = Sending(this, vault, now, io)

    /** False: it can't be read now; ask again later. */
    suspend fun open(): Boolean = changing.withLock {
        if (isOpen) return true
        withContext(NonCancellable) {
            val found = withContext(io) { try { file.read()?.let(Kept::read) ?: Kept() } catch (_: CantRead) { null } }
            if (found != null) {
                // Before anything can be added: only what an app that ended in the middle left behind.
                withContext(io) { vault.keepOnly(found.files) }
                isOpen = true
                show(found)
            }
            _cantRead.value = !isOpen
            isOpen
        }
    }

    private fun show(new: Kept) {
        kept = new
        _letters.value = new.letters
        _tasks.value = new.tasks
        _share.value = new.share
    }

    /** Out of the box and among those that wait, in one. Throws when the phone can't store it: then it isn't waiting, and its words are still in the box. */
    suspend fun add(letter: Letter) = change { it.copy(letters = it.letters + letter, notes = it.notes.filterNot { note -> note.isFor(letter) }) }

    /** What stands in all the boxes, with the begun answers. Asked for when it is its turn: a message may have left its box meanwhile. */
    suspend fun keep(all: () -> Pair<List<Note>, Map<String, String>>) = change { all().let { (notes, answers) -> it.copy(notes = notes.filterNot(Note::isEmpty), answers = answers) } }

    /**
     * Back into its box, in one: `into` says what stands there then. Null: too late, it may be with Score already. One that Score refused
     * can always go. `isSure`: Score was asked, and doesn't have it.
     */
    suspend fun takeBack(key: String, isSure: Boolean = false, into: (Letter) -> Note): Letter? {
        var taken: Letter? = null
        // What another app wrote never comes into the box of the person's own words.
        if (_letters.value.find { it.key == key }?.shared != null) return takeBackShare(key, isSure)
        change { all ->
            val one = all.letters.find { it.key == key && it.canGoBack(isSure) } ?: return@change all
            taken = one
            all.copy(letters = all.letters - one, notes = all.notes.filterNot { it.isFor(one) } + into(one))
        }
        return taken
    }

    private fun Letter.canGoBack(isSure: Boolean) = isSure || !mayHaveArrived || refused != null

    /** It is a thing that isn't sent again; one that came meanwhile stays where it is. */
    private suspend fun takeBackShare(key: String, isSure: Boolean): Letter? {
        var taken: Letter? = null
        change { all ->
            val one = all.letters.find { it.key == key && it.canGoBack(isSure) }
            if (one == null || all.share != null) return@change all
            taken = one
            all.copy(letters = all.letters - one, share = Share.of(one, UUID.randomUUID().toString()))
        }
        return taken
    }

    /** In the place of one that wasn't sent: the person has just handed this one over. */
    suspend fun keepShare(new: Share) = replacingShare { it.copy(share = new) }

    /** The person's words to it, while they write them. */
    suspend fun writeShare(id: String, words: String, to: ShareTo?) = change { if (it.share?.id != id) it else it.copy(share = it.share.copy(words = words, to = to)) }
    suspend fun dropShare(id: String) = replacingShare { if (it.share?.id == id) it.copy(share = null) else it }

    /** What stood on the screen becomes a message, in one. False: another thing stands there by now, and nothing is sent. */
    suspend fun sendShare(id: String, letter: (Share) -> Letter): Boolean = takeShare(id) { all, share -> all.copy(letters = all.letters + letter(share), share = null) }

    /** The same for the page "New task", which takes no files. False too when something stands on that page. */
    suspend fun shareToForm(id: String, form: (Share) -> TaskForm): Boolean =
        takeShare(id) { all, share -> if (share.files.isNotEmpty() || all.form != null) null else all.copy(form = form(share), share = null) }

    private suspend fun takeShare(id: String, what: (Kept, Share) -> Kept?): Boolean {
        var isDone = false
        change { all ->
            val new = all.share?.takeIf { it.id == id }?.let { what(all, it) } ?: return@change all
            isDone = true
            new
        }
        return isDone
    }

    private suspend fun replacingShare(what: (Kept) -> Kept) {
        var before = emptySet<String>()
        change { before = it.files; what(it) }
        // First the list, or it could name a file that is gone.
        withContext(NonCancellable + io) { (before - kept.files).forEach(vault::delete) }
    }

    suspend fun again(key: String) {
        change(key) { it.copy(refused = null) }
    }

    /** All of it goes, read or not: the phone isn't linked any more, or the person said so. */
    suspend fun forget() = changing.withLock {
        withContext(NonCancellable + io) {
            show(Kept())
            isOpen = false
            isBehind = false
            _cantRead.value = false
            // In this order, for an app that ends in between: the list must not name files that are gone.
            file.delete()
            vault.deleteAll()
            isOpen = true
        }
    }

    /** Off the page and among those that wait, in one. Throws when the phone can't store it. */
    suspend fun addTask(task: NewTask) = change { it.copy(tasks = it.tasks + task, form = null) }

    /** What stands on the page "New task". */
    suspend fun keepForm(form: () -> TaskForm?) = change { it.copy(form = form()?.takeUnless(TaskForm::isEmpty)) }

    /** Before it is sent: when the app ends before the answer, the same words go with the same key again. */
    suspend fun addComment(comment: Comment) = change { it.copy(comments = it.comments.filterNot { one -> one.box == comment.box && one.text == comment.text } + comment) }
    suspend fun keepComments(isKept: (Comment) -> Boolean) = change { it.copy(comments = it.comments.filter(isKept)) }

    /** Null: too late, Score may have it. */
    suspend fun takeTask(key: String): NewTask? {
        var taken: NewTask? = null
        change { all ->
            val one = all.tasks.find { it.key == key && (!it.mayHaveArrived || it.refused != null) } ?: return@change all
            taken = one
            all.copy(tasks = all.tasks - one)
        }
        return taken
    }

    internal suspend fun changeTask(key: String, what: (NewTask) -> NewTask): NewTask? {
        change { all -> all.copy(tasks = all.tasks.map { if (it.key == key) what(it) else it }) }
        return _tasks.value.find { it.key == key }
    }

    internal suspend fun arrived(letter: Letter) = arrived(letter.files) { it.copy(letters = it.letters.filterNot { one -> one.key == letter.key }) }
    internal suspend fun taskArrived(task: NewTask) = arrived(emptyList()) { it.copy(tasks = it.tasks.filterNot { one -> one.key == task.key }) }

    /** Score has it. When the phone can't write that down it is still true: after another start it is sent again, and Score knows its key. */
    private suspend fun arrived(files: List<Enclosed>, without: (Kept) -> Kept) = changing.withLock {
        withContext(NonCancellable) {
            show(without(kept))
            isBehind = true
            try {
                withContext(io) { file.write(kept.toBytes()) }
                isBehind = false
                withContext(io) { files.forEach { vault.delete(it.id) } }
            } catch (_: IOException) {
                Unit
            } catch (_: GeneralSecurityException) {
                Unit
            }
        }
    }

    private suspend fun change(what: (Kept) -> Kept) = changing.withLock {
        if (!isOpen) throw CantRead()
        // Once begun it is finished, or the phone and the screen would say different things.
        withContext(NonCancellable) {
            val new = what(kept)
            if (new != kept || isBehind) {
                withContext(io) { file.write(new.toBytes()) }
                isBehind = false
                show(new)
            }
        }
    }

    internal suspend fun change(key: String, what: (Letter) -> Letter): Letter? {
        change { all -> all.copy(letters = all.letters.map { if (it.key == key) what(it) else it }) }
        return _letters.value.find { it.key == key }
    }
}
