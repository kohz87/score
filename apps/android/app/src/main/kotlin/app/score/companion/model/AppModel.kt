package app.score.companion.model

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.score.companion.core.Base64Url
import app.score.companion.core.api.Device
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.Way
import app.score.companion.core.link.LinkCode
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.phoneName
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Failure
import app.score.companion.core.net.KeyCantSign
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.net.traceOf
import app.score.companion.core.net.waitSeconds
import app.score.companion.core.told.Ledger
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.time.ZoneId
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class AppModel(
    private val phone: Phone,
    private val readingOf: (LinkRecord, PhoneIdentity) -> Reading = { record, own -> Reading(doorsOf(record, own), phone::now) },
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel(), LiveOwner {
    private val _stage = MutableStateFlow<Stage>(Stage.Opening)
    private val _inside = MutableStateFlow(Inside())
    val stage: StateFlow<Stage> = _stage.asStateFlow()
    val inside: StateFlow<Inside> = _inside.asStateFlow()

    /** Before anything is read it counts as wished: the picture in the recent apps shows nothing. */
    private val _hidesDetails = MutableStateFlow(true)
    val hidesDetails: StateFlow<Boolean> = _hidesDetails.asStateFlow()

    private var record: LinkRecord? = null
    private var reading: Reading? = null
    /** What is read and what is pressed in the chats; there as long as the link is. */
    private var live: Live? = null
    var talking: Talking? = null
        private set
    val writing = Writing(phone, _inside, viewModelScope, io, ::say, { live?.touch(null, Part.TASKS, Part.HOME, Part.WAITING) }) { live?.touch(ChatKey(it.chatId, it.topicId), Part.CHATS) }
    val files = Files(viewModelScope, io, say = ::say)
    val drawings = Drawings(viewModelScope, io, phone::mermaid)
    val watching = Watching(phone, viewModelScope, io, ::say) { live?.touch(null, Part.HOME, Part.CHATS, Part.TASKS) }
    val notes = Notes(phone, _inside, viewModelScope, io, ::say)
    val updating = Updating(phone, _inside, viewModelScope, io)
    val arriving = Arriving(_inside, phone)
    var deciding: Deciding? = null
        private set
    var acting: Acting? = null
        private set
    var settling: Settling? = null
        private set
    private var shown = Shown()
    private var isVisible = false
    private var opening: Job? = null
    private var loop: Job? = null
    private var linking: Job? = null
    private val notices = Notices(_inside, viewModelScope)
    private val changing = Mutex()
    /** Goes up when a change begins and when it ends: settings read before the last of these are old. The door takes one request at a time,
     *  so a reading that began during a change ends after it. */
    override var changes = 0
        private set

    init {
        writing.watch().also { notes.watch() }
        viewModelScope.launch { phone.telling.state.collect { now -> _inside.update { it.copy(tell = now) } } }
        viewModelScope.launch { phone.telling.cameFor.collect { now -> _inside.update { it.copy(cameFor = now) } } }
        open()
    }

    /** Until the link was read, or there is surely none. A Keystore that fails says nothing about what lies there. */
    private fun open() {
        opening?.cancel()
        opening = viewModelScope.launch {
            var failures = 0
            while (true) {
                // First, for the person has to hear what waits before they give up the link.
                writing.open()
                try {
                    val kept = withContext(io) { phone.link()?.let { it to (phone.identity() ?: throw CantRead()) } }
                    if (kept != null) return@launch enter(kept.first, kept.second)
                    // Without the link nobody could be told what waits.
                    writing.forget().also { notes.forget() }
                    return@launch ready(null)
                } catch (_: CantRead) {
                    _stage.value = Stage.CantRead
                    delay(waitSeconds(++failures).seconds)
                }
            }
        }
    }

    private fun enter(kept: LinkRecord, own: PhoneIdentity) {
        record = kept
        val new = readingOf(kept, own).also { reading = it }
        val live = Live(new, _inside, this, phone::now, phone.time).also { live = it }
        talking = Talking(new, live, _inside, viewModelScope, ::say, writing.boxes::answered)
        deciding = Deciding(new, live, _inside, viewModelScope, phone, ::say)
        acting = Acting(new, live, _inside, viewModelScope, phone, ::say, writing.boxes::answered)
        settling = Settling(new, live, _inside, viewModelScope, phone, ::say)
        files.reading = new
        updating.reading = new
        watching.reading = new
        _hidesDetails.value = kept.hideDetails
        _inside.value = Inside(
            lockAfterMinutes = kept.lockAfterMinutes, canLock = phone.hasScreenLock, letters = phone.outbox.letters.value, cantReadLetters = phone.outbox.cantRead.value, kept = phone.outbox.tasks.value,
            unsavedNotes = _inside.value.unsavedNotes, cantReadNotes = _inside.value.cantReadNotes, way = kept.way, share = phone.outbox.share.value, toldOfApp = kept.toldOfApp, tell = phone.telling.state.value, cameFor = phone.telling.cameFor.value,
        )
        phone.telling.follow(kept.way)
        show()
    }

    private fun show() {
        if (record == null) return
        if (!phone.hasScreenLock) phone.lock.opened()
        _inside.update { it.copy(canLock = phone.hasScreenLock) }
        _stage.value = if (phone.lock.isLocked) Stage.Locked else Stage.Inside
        begin()
    }

    fun unlocked() {
        phone.lock.opened()
        show()
    }

    fun cameToScreen() {
        isVisible = true
        phone.telling.look().also { drawings.goOn() }
        phone.lock.cameBack(record?.lockAfterMinutes ?: 0)
        // The app may have been updated, or the person has come home.
        if (_stage.value in listOf(Stage.Inside, Stage.Locked) || _stage.value is Stage.TooOld) show()
        if (_stage.value == Stage.CantRead) open()
    }

    fun leftScreen() {
        isVisible = false
        arriving.left()
        phone.telling.isLooking = false
        if (_stage.value == Stage.CantRead) opening?.cancel()
        phone.lock.left()
        loop?.cancel()
        writing.leave().also { notes.leave() }
        files.stop().also { drawings.rest() }
        watching.leave()
        // Nobody sees the number any more, and nobody may say yes to it.
        if (linking?.isActive == true) stopLinking(Ended("Linking stopped, because you left the app. Make a new code in Score and scan it."))
    }

    fun again() = if (_stage.value == Stage.CantRead) open() else show()

    /** What the person looks at now. */
    fun show(what: Shown) {
        shown = what
        live?.show(what).also { notes.show(what.at == At.YOU, what.page.takeIf { what.run { chat == null && task == null && screen == null } }) }
        what.chat?.let { chat -> told { it.about.what == "chat" && it.about.id == chat.chatId } }
        what.task?.let { id -> told { it.about.what == "task" && it.about.id == id } }
    }

    /** The person sees these now, so their notifications go. */
    private fun told(isIt: (Ledger.Entry) -> Boolean) {
        viewModelScope.launch { phone.telling.step { it.seen { one -> one.kind != Ledger.WAITS && isIt(one) } } }
    }

    fun arrived() = phone.telling.arrived()

    /** The person is back from a question or a page of Android about notifications. */
    fun lookAtRights() = phone.telling.look()

    /** How they want to be told while they don't look. */
    fun tellBy(way: Way) {
        val now = record ?: return
        _inside.update { it.copy(way = way) }
        viewModelScope.launch {
            // Stored first: the service reads it there.
            keep(now.copy(way = way))
            phone.telling.follow(way)
        }
    }

    /** Keeps up with Score as long as somebody looks. In the pocket it asks no more; what was pressed just before still arrives. */
    private fun begin() {
        loop?.cancel()
        val live = live ?: return
        if (!isVisible || _stage.value != Stage.Inside) return
        phone.telling.isLooking = true
        live.show(shown)
        watching.begin()
        checkNotNull(reading).let { writing.begin(it); notes.begin(it) }
        loop = viewModelScope.launch {
            val end = live.run()
            if (end is Told.TooOld) {
                writing.leave().also { notes.leave() }
                _stage.value = Stage.TooOld(end.message)
                updating.look()
            } else removed()
        }
    }

    override fun reached() = writing.reached().also { notes.reached() }
    override val timezone get() = phone.timezone
    override fun screenMoved(agentId: String?) = watching.moved(agentId)
    override fun noteMoved(path: String?) = notes.moved(path)

    override suspend fun waitingRead(inside: Inside) {
        arriving.read(inside)
        val ids = inside.waiting.mapTo(HashSet()) { noticeIdOf(it) }
        phone.telling.step { it.read(ids, inside.waitingSeq) }
    }

    override suspend fun settingsRead(settings: PhoneSettings, isWhole: Boolean) {
        keepWish(settings)
        // Quiet hours go with the person to another time zone.
        if (isWhole && settings.quiet.on && settings.quiet.timezone != phone.timezone) change { it }
    }

    // Linking

    /** What the camera read. True: that was a code of Score, stop looking. */
    fun scanned(text: String): Boolean {
        if (linking?.isActive == true || _stage.value !is Stage.Linking) return true
        return when (val scanned = readLinkCode(text)) {
            Scanned.NotScore -> false
            Scanned.Newer -> true.also { ready(Ended("This code is from a newer Score. Update this app, then scan it again.")) }
            is Scanned.Good -> true.also { begin(scanned.code) }
        }
    }

    private fun begin(code: LinkCode) {
        val before = linking
        _stage.value = Stage.Linking(LinkStep.Reaching)
        linking = viewModelScope.launch {
            // One that was stopped still takes its keys away, and must not take the new ones.
            try {
                before?.join()
                link(code)
            } finally {
                code.forget()
            }
        }
    }

    fun cancelLinking() = stopLinking(null)

    /** The linker still tells Score, for a few seconds at most; then nothing of it goes on. */
    private fun stopLinking(why: Ended?) {
        linking?.cancel()
        ready(why)
    }

    private fun ready(trouble: Ended?) {
        _stage.value = Stage.Linking(LinkStep.Ready(trouble))
    }

    private suspend fun link(code: LinkCode) {
        var isLinked = false
        // What a throw means, by how far it got.
        var step = Why.NO_KEYS
        var own: PhoneIdentity? = null
        try {
            val (identity, approval) = withContext(io) { phone.newKeys() }
            own = identity
            val failure = Linker(identity, phoneName(phone.name), approval).link(code) {
                _stage.value = Stage.Linking(LinkStep.Number(it, approval != null))
            }
            if (failure != null) return ready(linkingEnded(failure))
            step = Why.NOT_STORED
            val new = recordOf(code)
            withContext(io) { phone.keep(new) }
            isLinked = true
            // The person has just shown who they are.
            phone.lock.opened()
            enter(new, identity)
        } catch (e: KeyCantSign) {
            ready(linkingEnded(Failure(Why.CANT_SIGN, traceOf(e))))
        } catch (e: IOException) {
            ready(linkingEnded(Failure(step, traceOf(e))))
        } catch (e: GeneralSecurityException) {
            ready(linkingEnded(Failure(step, traceOf(e))))
        } catch (e: ProviderException) {
            ready(linkingEnded(Failure(step, traceOf(e))))
        } finally {
            // Keys that nobody knows are of no use, however it ended.
            if (!isLinked) withContext(NonCancellable) { takeBack(code, own.takeIf { step == Why.NOT_STORED }) }
        }
    }

    private fun recordOf(code: LinkCode) = LinkRecord(Base64Url.of(code.scoreKey), code.home, code.outside)

    /** `linkedAs`: Score has this phone in its list already, and must not keep one there whose keys are gone. */
    private suspend fun takeBack(code: LinkCode, linkedAs: PhoneIdentity?) {
        if (linkedAs != null) withTimeoutOrNull(TAKE_BACK_MS.milliseconds) {
            readingOf(recordOf(code), linkedAs).run { api.unlink(); close() }
        }
        withContext(io) { phone.forget() }
    }

    // You

    /** What may interrupt, quiet hours, hidden details. Shown at once, and put back when Score doesn't take it. */
    fun change(what: (PhoneSettings) -> PhoneSettings) {
        val reading = reading ?: return
        viewModelScope.launch {
            changing.withLock {
                // Counted when it is shown, not when it was pressed: it may have waited for the one before it, and a reading begun meanwhile.
                changes += 1
                try {
                    send(reading, what)
                } finally {
                    changes += 1
                }
            }
        }
    }

    private suspend fun send(reading: Reading, what: (PhoneSettings) -> PhoneSettings) {
        val before = _inside.value.device ?: return
        val wish = what(before.settings).let { it.copy(quiet = it.quiet.copy(timezone = phone.timezone)) }
        setSettings(wish)
        when (val told = reading.api.change(wish)) {
            is Told.Good -> setSettings(told.value).also { keepWish(told.value) }
            Told.Removed -> loop?.cancel().also { removed() }
            else -> {
                setSettings(before.settings)
                say(if (told is Told.Refused) told.message else "Score wasn’t reached. Nothing was changed.")
            }
        }
    }

    private fun setSettings(settings: PhoneSettings) =
        _inside.update { it.copy(device = it.device?.run { Device(id, name, linkedAt, approves, settings) }) }

    private suspend fun keepWish(settings: PhoneSettings) {
        _hidesDetails.value = settings.hideDetails
        record?.let { if (it.hideDetails != settings.hideDetails) keep(it.copy(hideDetails = settings.hideDetails)) }
    }

    fun lockAfter(minutes: Int) {
        val now = record ?: return
        _inside.update { it.copy(lockAfterMinutes = minutes) }
        viewModelScope.launch { keep(now.copy(lockAfterMinutes = minutes)) }
    }

    private suspend fun keep(new: LinkRecord) {
        record = new
        troubleOf { withContext(io) { phone.keep(new) } }?.let(::say)
    }

    /** The bell told of this app, and does so once. */
    fun toldOfApp(build: Int) {
        val now = record?.takeIf { it.toldOfApp < build } ?: return
        _inside.update { it.copy(toldOfApp = build) }
        viewModelScope.launch { keep(now.copy(toldOfApp = build)) }
    }

    /** Sends what was to be forgotten, for after it nobody can, and tells Score. When nobody answers, the phone forgets all the same, and the person hears what is left to do. */
    fun unlink() {
        val reading = reading ?: return
        loop?.cancel()
        viewModelScope.launch {
            val isForgotten = notes.remembered.finish()
            val told = reading.api.unlink()
            val isKnown = told is Told.Good || told == Told.Removed || told == Told.ShutOut
            forget()
            ready(unlinkedWith(isKnown, isForgotten))
        }
    }

    /** From "Removed", when Score doesn't let this phone in, or when it can't read its link: everything goes, then the camera. */
    fun linkAgain() {
        opening?.cancel()
        loop?.cancel()
        viewModelScope.launch {
            forget()
            ready(null)
        }
    }

    private suspend fun removed() {
        forget()
        _stage.value = Stage.Removed
    }

    /** All or nothing, also when the one who asked is stopped meanwhile. */
    private suspend fun forget() = withContext(NonCancellable) {
        val old = reading
        record = null
        reading = null
        live = null
        talking = null
        deciding = null
        acting = null
        settling = null
        shown = Shown()
        files.forget().also { drawings.forget() }
        watching.forget()
        updating.forget()
        _inside.value = Inside()
        arriving.left()
        _hidesDetails.value = true
        writing.forget().also { notes.forget() }
        phone.telling.follow(null)
        phone.telling.forget()
        // What the disk doesn't give up is worth nothing without its key.
        troubleOf { withContext(io) { phone.forget() } }
        old?.close()
    }

    fun send(key: ChatKey, isHome: Boolean) {
        viewModelScope.launch { writing.send(key, isHome) }
    }

    fun create() {
        viewModelScope.launch { writing.tasks.create(ZoneId.systemDefault()) }
    }

    /** One sentence at the bottom of the screen, for a while. */
    fun say(sentence: String) = notices.say(sentence)

    private companion object {
        const val TAKE_BACK_MS = 4_000
    }
}
