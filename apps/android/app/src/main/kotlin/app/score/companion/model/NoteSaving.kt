package app.score.companion.model

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.referentialEqualityPolicy
import androidx.compose.runtime.setValue
import app.score.companion.core.api.Note
import app.score.companion.core.api.nameOf
import app.score.companion.core.net.Outgoing
import app.score.companion.core.net.Told
import app.score.companion.core.net.waitSeconds
import app.score.companion.core.note.Change
import app.score.companion.core.note.Desk
import app.score.companion.core.note.Ended
import app.score.companion.core.note.NoteDraft
import app.score.companion.core.note.NotePicture
import app.score.companion.core.note.NoteSaver
import app.score.companion.core.note.NoteText
import app.score.companion.core.note.Rename
import app.score.companion.core.note.nameFor
import app.score.companion.core.note.titleOf
import app.score.companion.core.note.wordsBetween
import app.score.companion.core.talk.Enclosed
import java.util.UUID
import kotlin.time.ComparableTimeMark
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okio.BufferedSink

/** One note while it is on the page, and until Score has all of it. */
class WrittenNote internal constructor(first: NoteDraft, private val of: NoteSaving) : Desk {
    /** Compared by itself: to compare two texts at each letter would cost more than the letter. */
    override var draft by mutableStateOf(first, referentialEqualityPolicy())
    /** What Score said of it last. Null: not read since the app began. */
    var note by mutableStateOf<Note?>(null)
        internal set
    /** Its text on the screen; null: nobody has it open. */
    var page by mutableStateOf<OpenNote?>(null)
        internal set
    var stand by mutableStateOf<Stand>(Stand.Quiet)
        internal set
    /** The person writes the title now, so it isn't sent half. */
    var isNaming = false
    /** What the person hears when Score has it; null: nobody waits for that. */
    internal var tells: String? = null
    private var isTold = false
    /** The sheet to choose between both texts was shown for what stands against each other now. */
    var isAsked by mutableStateOf(false)

    /** Every name that it had: its page may still ask for it by an older one. */
    internal val names = listOfNotNull(first.id, first.path).toHashSet()
    internal val turn = Mutex()
    internal var keeping: Job? = null
    internal var waiting: Job? = null
    internal var again: Job? = null
    internal val jobs = HashSet<Job>()
    internal var firstAt: ComparableTimeMark? = null
    internal var lastAt: ComparableTimeMark? = null
    internal var failures = 0

    /** Its present name. */
    fun isAt(name: String) = name == draft.path || name == draft.id
    /** The name that Score has for it, whatever the person writes over it. */
    internal val shownTitle: String get() = if (draft.path == null) draft.title else note?.takeIf { it.path == draft.path }?.title ?: nameOf(draft.path!!)
    val title: String get() = draft.rename?.title ?: shownTitle
    val canWrite: Boolean get() = note?.readOnly == null && stand !is Stand.Gone

    override suspend fun keep() = of.keep(this)
    override fun take(changes: List<Change>) = page?.takeIn(changes) ?: true
    override fun wasJoined() = of.say("This note was changed elsewhere too. Both are in it.")
    override fun wasRead(note: Note) { this.note = note }
    override suspend fun bring(file: Enclosed, trouble: (Told.Trouble) -> Unit) = of.bring(file, trouble)
    override suspend fun own(picture: NotePicture) = of.own(this, picture)
    override fun leftOut(words: String) = of.say(words)
    override fun nowHidden() {
        // One sentence takes the place of the other, so it goes with the one that is still to come.
        if (tells != null) tells += " $NOW_HIDDEN" else of.say(NOW_HIDDEN)
        of.refresh(this)
    }

    internal fun tell(end: Ended?) {
        val words = tells ?: return
        when (end) {
            Ended.Saved -> { tells = null; of.say(words) }
            is Ended.Refused -> { tells = null; of.say("Kept on this phone. Score didn’t take it.") }
            is Ended.Later -> if (end.trouble != null && !isTold) { isTold = true; of.say(KEPT) }
            else -> Unit
        }
    }
    internal fun tellKept() { if (tells != null && !isTold) { isTold = true; of.say(KEPT) } }

    private companion object { const val KEPT = "Kept on this phone. It is saved when Score answers." }
}

/** Said once, with the answer that brought it. */
const val NOW_HIDDEN = "Agents can’t read this note now. You can open it to them on the web."

/** How it stands with what was written. */
sealed interface Stand {
    data object Quiet : Stand
    /** Score didn't answer. It is tried again by itself. */
    data object Waits : Stand
    /** Both changed the same place. */
    class Choose(val theirs: Note) : Stand
    data object Gone : Stand
    class Refused(val message: String) : Stand
}

/**
 * Brings what is written on notes to Score, and until then into the sealed drafts. Everything here happens on the thread of the screen; only asking and storing wait.
 * A letter is on the disk after 300 ms, and on its way a second after the last one, but at least every ten seconds.
 */
class NoteSaving(private val phone: Phone, private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val bytesOf: suspend (NotePicture) -> ByteArray?, internal val say: (String) -> Unit) {
    private val drafts get() = phone.drafts
    private val notes = mutableStateMapOf<String, WrittenNote>()
    private var reading: Reading? = null
    private var saver: NoteSaver? = null
    private var isOn = false
    private var wasFull = false

    /** Those that Score doesn't have yet and that nobody finds by looking at the page they write on. */
    val waiting: List<WrittenNote> get() = notes.values.filter { it.stand != Stand.Quiet && !it.draft.isSaved }.sortedBy { it.title }

    /** By its present name; by an older one only when no other has that now. */
    fun find(name: String): WrittenNote? = notes.values.run { find { it.isAt(name) } ?: find { name in it.names } }

    /** The quick note that nobody pressed Save on yet. */
    val quick: WrittenNote? get() = notes.values.find { it.draft.isOpen }

    /** On the page. Of a note that waits here it is the phone's own text. */
    fun open(note: Note): WrittenNote {
        // One that is only left over knows an older text.
        fun known() = notes.values.find { it.isAt(note.path) }
        known()?.let { if (it.page == null && it.draft.isSaved) notes -= it.draft.id }
        val one = known() ?: add(NoteDraft(UUID.randomUUID().toString(), note.path, note.title, etag = note.etag, base = note.body))
        if (one.note == null) one.note = note
        return one.also(::show)
    }

    fun add(draft: NoteDraft) = WrittenNote(draft, this).also { notes[draft.id] = it }

    fun show(one: WrittenNote) {
        if (one.page != null) return
        one.page = OpenNote(one.draft.now, { phone.time.markNow().minus(began).inWholeMilliseconds }, (one.note?.properties ?: 0) > 0, say) { change ->
            one.draft = one.draft.typed(change)
            typed(one)
        }
    }
    private val began = phone.time.markNow()

    /** Nobody has it open any more. */
    fun close(one: WrittenNote) {
        one.page?.hearAll()
        one.page = null
        one.isNaming = false
        if (one.draft.isOpen && one.draft.run { title.isBlank() && now.text.isBlank() }) return drop(one)
        now(one)
    }

    private fun WrittenNote.start(what: suspend () -> Unit): Job = scope.launch { what() }.also { job -> jobs += job; job.invokeOnCompletion { jobs -= job } }

    /** Something of it is new. */
    fun typed(one: WrittenNote) {
        val now = phone.time.markNow()
        one.lastAt = now
        if (one.firstAt == null) one.firstAt = now
        if (one.stand is Stand.Refused) one.stand = Stand.Quiet
        if (one.keeping?.isActive != true) one.keeping = scope.launch { delay(KEPT_AFTER); one.keep() }
        if (one.waiting?.isActive != true) one.waiting = scope.launch {
            while (true) {
                val wait = minOf(SENT_AFTER - (one.lastAt?.elapsedNow() ?: SENT_AFTER), SENT_AT_LEAST - (one.firstAt?.elapsedNow() ?: SENT_AT_LEAST))
                if (wait <= Duration.ZERO) break
                delay(wait)
            }
            one.firstAt = null
            if (!one.isNaming) send(one)
        }
    }

    /** On leaving it: without waiting for more letters. */
    private fun now(one: WrittenNote) {
        one.waiting?.cancel()
        one.firstAt = null
        one.start { one.keep() }
        send(one)
    }

    fun name(one: WrittenNote, title: String) {
        val draft = one.draft
        one.draft = when {
            draft.path == null -> draft.copy(title = title)
            // Pressed into, or written and taken back: a file may have signs in its name that a new one gets none of.
            title.isBlank() || title == one.shownTitle || nameFor(title) == nameOf(draft.path!!) -> draft.copy(rename = null)
            else -> draft.copy(rename = Rename(UUID.randomUUID().toString(), title))
        }
        typed(one)
    }

    fun named(one: WrittenNote) {
        one.isNaming = false
        if (one.draft.rename != null || one.draft.path == null) now(one)
    }

    suspend fun keep(one: WrittenNote): Boolean {
        if (notes[one.draft.id] !== one) return true
        val isThere = if (one.draft.isSaved) drafts.drop(one.draft.id) else drafts.put(one.draft)
        // Before it was opened the disk may still answer; what is written stands in memory until then.
        if (!isThere && !wasFull && !drafts.cantRead.value && drafts.open() && !drafts.put(one.draft)) {
            wasFull = true
            say("This phone couldn’t store what you write. Is its storage full? Keep the app open until the note is saved.")
        }
        if (isThere) wasFull = false
        return isThere
    }

    fun send(one: WrittenNote) {
        // One that was forgotten may still stand on a page; the next Score is not to hear of it.
        if (one.draft.isOpen || notes[one.draft.id] !== one) return
        if (!isOn) return one.tellKept()
        one.start { one.turn.withLock { settle(one, (saver ?: return@withLock).send(one)) } }
    }

    private suspend fun settle(one: WrittenNote, end: Ended?) {
        one.draft.path?.let(one.names::add)
        one.again?.cancel()
        if (end !is Ended.Later) one.failures = 0
        one.stand = when (end) {
            null, Ended.Saved -> Stand.Quiet
            is Ended.Later -> {
                one.again = scope.launch {
                    if (end.trouble != null) delay(waitSeconds(++one.failures).seconds)
                    // What came from elsewhere goes in as soon as the finger is off the page and the keyboard lets go of its word.
                    else do delay(QUARTER) while (one.page?.isHeld == true)
                    // Nothing of one's own to send: then it is read once more, or what came would be missed.
                    if (end.trouble == null && one.draft.isSaved) refresh(one) else send(one)
                }
                if (end.trouble == null || one.draft.isSaved) Stand.Quiet else Stand.Waits
            }
            is Ended.Choose -> Stand.Choose(end.theirs)
            Ended.Gone -> Stand.Gone
            is Ended.Refused -> Stand.Refused(end.message)
        }
        if (one.stand == Stand.Quiet && end !is Ended.Later) one.isAsked = false
        one.keep()
        one.tell(end)
        if (one.page == null && one.draft.isSaved) notes -= one.draft.id
    }

    /** Somebody changed it in Score, or something else of it there. */
    fun refresh(one: WrittenNote) {
        if (one.draft.path == null || !isOn) return
        one.start { one.turn.withLock { read(one) } }
    }

    private suspend fun read(one: WrittenNote) {
        val end = (saver ?: return).read(one)
        // What stood open for the person's choice is decided by a whole round.
        if (end != null || one.draft.isSaved) settle(one, end) else send(one)
    }

    /** Alone with the note, after everything written on it is in Score. Null: it isn't, and the page says why. */
    suspend fun <T> alone(one: WrittenNote, what: suspend (NoteDraft) -> T): T? = one.turn.withLock {
        one.page?.hearAll()
        settle(one, (saver ?: return null).send(one))
        if (one.draft.isSaved && one.stand == Stand.Quiet) what(one.draft) else null
    }

    /** It lies elsewhere now. */
    suspend fun moved(one: WrittenNote, path: String, etag: String) {
        one.draft = one.draft.copy(path = path, etag = etag)
        one.names += path
        one.keep()
    }

    // When both changed the same place, and when it is gone

    private fun WrittenNote.now(text: NoteText) {
        page?.hearAll()
        val news = wordsBetween(draft.now, text)
        // The person pressed for this, so it doesn't wait for a word that a keyboard still holds.
        if (page?.takeIn(news) == false) { page = null; scope.launch { show(this@now) } }
    }

    /** Theirs stays the note; mine becomes one beside it. */
    fun keepBoth(one: WrittenNote) = choose(one) { theirs, now ->
        fun copy(id: String) = one.draft.also { one.page?.hearAll() }.let { one.draft.apart(id, titleOf(one.title, ", from this phone")) }
        val mine = add(copy(UUID.randomUUID().toString()))
        // Written down before the other gives way, with what is written while that goes on.
        do {
            val had = mine.draft.now
            if (!mine.keep()) { notes -= mine.draft.id; return@choose false }
            copy(mine.draft.id).let { if (!it.now.isSame(had)) mine.draft = it }
        } while (!mine.draft.now.isSame(had))
        now()
        one.draft = one.draft.under(theirs.body, theirs.etag)
        send(mine)
        say("Both are kept. Yours is “${mine.title}”.")
        true
    }

    fun useMine(one: WrittenNote) = choose(one) { theirs, _ -> one.draft = one.draft.over(theirs.body.knowing(one.draft.now), theirs.etag); true }

    fun useTheirs(one: WrittenNote) = choose(one) { theirs, now -> now(); one.draft = one.draft.under(theirs.body, theirs.etag); true }

    private fun choose(one: WrittenNote, how: suspend (Note, () -> Unit) -> Boolean) {
        one.start {
            one.turn.withLock {
                val theirs = (one.stand as? Stand.Choose)?.theirs ?: return@withLock
                if (!how(theirs) { one.now(theirs.body) }) return@withLock say("This phone couldn’t store the copy, so nothing was changed. Is its storage full?")
                one.note = theirs
                one.stand = Stand.Quiet
                one.isAsked = false
                one.keep()
            }
            send(one)
        }
    }

    /** What was written goes on as a note of its own, on the same page. */
    fun asNew(one: WrittenNote) {
        one.start {
            one.turn.withLock {
                val title = one.title
                one.draft = one.draft.apart(one.draft.id, title)
                one.note = null
                one.stand = Stand.Quiet
                one.keep()
            }
            send(one)
        }
    }

    /** Score has deleted it, and what was written meanwhile waits for the person. */
    fun lost(one: WrittenNote) {
        one.stand = Stand.Gone
        one.start { one.keep() }
    }

    /** The person said so, or nothing of it is left to keep. */
    fun drop(one: WrittenNote) {
        for (job in listOfNotNull(one.keeping, one.waiting, one.again) + one.jobs) job.cancel()
        one.page = null
        notes -= one.draft.id
        scope.launch { drafts.drop(one.draft.id) }
    }

    // Pictures

    suspend fun bring(file: Enclosed, trouble: (Told.Trouble) -> Unit): String? {
        val api = reading?.api ?: return null
        val vault = drafts.vault
        if (!withContext(io) { vault.isWhole(file.id, file.key, file.size) }) return null.also { trouble(Told.Refused("lost", "This phone can’t read a picture any more, so it was left out. Add it again.")) }
        val bytes = object : Outgoing {
            override val size = file.size
            override fun writeTo(sink: BufferedSink) = vault.copy(file.id, file.key, sink)
        }
        // Score looks at the kind, and not each phone knows it by the name.
        val type = file.type ?: "image/" + file.name.substringAfterLast('.').replace("jpg", "jpeg")
        return when (val told = api.upload(api.uploading(file.name, type, bytes))) {
            is Told.Good -> told.value.id
            is Told.Refused -> null.also { trouble(Told.Refused(told.code, "Score didn’t take a picture: ${told.message}")) }
            is Told.Trouble -> null.also { trouble(told) }
        }
    }

    suspend fun own(one: WrittenNote, picture: NotePicture): Enclosed? {
        val bytes = bytesOf(picture) ?: fetched(one.draft.path ?: one.draft.from ?: return null, picture) ?: one.draft.from?.let { fetched(it, picture) } ?: return null
        val name = "picture.${picture.type.substringAfterLast('/').replace("jpeg", "jpg")}"
        return (withContext(io) { drafts.vault.bring(Picked(name) { Content(name, true, bytes.inputStream()) }) } as? Brought.Here)?.file
    }

    private suspend fun fetched(path: String, picture: NotePicture): ByteArray? {
        val api = reading?.api?.notes ?: return null
        val note = (api.note(path) as? Told.Good)?.value ?: return null
        val at = note.body.pictures.find { it.picture.isSame(picture) } ?: return null
        return (api.picture(path, note.etag, at.picture.n) as? Told.Good)?.value
    }

    // With the app

    suspend fun begin(reading: Reading) {
        isOn = true
        this.reading = reading
        saver = saver ?: NoteSaver(reading.api.notes)
        if (!drafts.open()) return
        for (draft in drafts.all.value) if (notes[draft.id] == null) add(draft)
        reached()
    }

    /** Score answers again. */
    fun reached() { for (one in notes.values.toList()) if (!one.draft.isSaved && one.stand !is Stand.Choose && one.stand !is Stand.Gone) send(one) }

    /** The app isn't on the screen any more. What was written goes to the disk now, and a last time to Score. */
    fun leave() {
        val all = notes.values.toList()
        for (one in all) {
            one.page?.hearAll()
            if (!one.draft.isSaved) now(one)
        }
        isOn = false
        val jobs = all.flatMap { it.jobs + listOfNotNull(it.again) }
        scope.launch {
            delay(AFTER_LEAVING)
            if (!isOn) jobs.forEach(Job::cancel)
        }
    }

    suspend fun forget() {
        isOn = false
        for (one in notes.values.toList()) (listOfNotNull(one.keeping, one.waiting, one.again) + one.jobs).forEach { it.cancel(); it.join() }
        notes.clear()
        reading = null
        saver = null
        drafts.forget()
    }

    private companion object {
        val QUARTER = 250.milliseconds
        val KEPT_AFTER = 300.milliseconds
        val SENT_AFTER = 1.seconds
        val SENT_AT_LEAST = 10.seconds
        val AFTER_LEAVING = 10.seconds
    }
}
