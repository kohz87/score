package app.score.companion.model

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.score.companion.core.Base64Url
import app.score.companion.core.api.Device
import app.score.companion.core.api.PhoneSettings
import app.score.companion.core.keep.LinkRecord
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
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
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

private const val AGAIN_SECONDS = 30
private const val SHUT_OUT_SECONDS = 60

class AppModel(
    private val phone: Phone,
    private val readingOf: (LinkRecord, PhoneIdentity) -> Reading = { record, own -> Reading(doorOf(record, own), phone::now) },
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    private val _stage = MutableStateFlow<Stage>(Stage.Opening)
    private val _inside = MutableStateFlow(Inside())
    val stage: StateFlow<Stage> = _stage.asStateFlow()
    val inside: StateFlow<Inside> = _inside.asStateFlow()

    /** Before anything is read it counts as wished: the picture in the recent apps shows nothing. */
    private val _hidesDetails = MutableStateFlow(true)
    val hidesDetails: StateFlow<Boolean> = _hidesDetails.asStateFlow()

    private var record: LinkRecord? = null
    private var reading: Reading? = null
    private var isVisible = false
    private var loop: Job? = null
    private var linking: Job? = null
    private var notice: Job? = null
    private val changing = Mutex()
    /** Goes up when a change begins and when it ends: settings read before the last of these are old. The door takes one request at a time,
     *  so a reading that began during a change ends after it. */
    private var changes = 0

    init {
        viewModelScope.launch {
            val (kept, own) = withContext(io) { phone.link() to phone.identity() }
            if (kept == null || own == null) _stage.value = Stage.Linking(LinkStep.Ready()) else enter(kept, own)
        }
    }

    private fun enter(kept: LinkRecord, own: PhoneIdentity) {
        record = kept
        reading = readingOf(kept, own)
        _hidesDetails.value = kept.hideDetails
        _inside.value = Inside(lockAfterMinutes = kept.lockAfterMinutes, canLock = phone.hasScreenLock)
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
        phone.lock.cameBack(record?.lockAfterMinutes ?: 0)
        // The app may have been updated, or the person has come home.
        if (_stage.value in listOf(Stage.Inside, Stage.Locked) || _stage.value is Stage.TooOld) show()
    }

    fun leftScreen() {
        isVisible = false
        phone.lock.left()
        loop?.cancel()
        // Nobody sees the number any more, and nobody may say yes to it.
        if (linking?.isActive == true) stopLinking(Ended("Linking stopped, because you left the app. Make a new code in Score and scan it."))
    }

    fun again() = show()

    /** Reads now, and again and again while somebody looks. In the pocket it asks no more; what was pressed just before still arrives. */
    private fun begin() {
        loop?.cancel()
        val reading = reading ?: return
        if (!isVisible || _stage.value != Stage.Inside) return
        loop = viewModelScope.launch {
            reading.lookAround()
            var failures = 0
            while (true) {
                val before = changes
                val (inside, trouble) = reading.all(_inside.value)
                // Settings may have been pressed meanwhile, and they are the newer ones.
                val isNewest = before == changes
                _inside.update { inside.copy(notice = it.notice, lockAfterMinutes = it.lockAfterMinutes, device = if (isNewest) inside.device else it.device ?: inside.device) }
                if (isNewest) inside.device?.settings?.let {
                    keepWish(it)
                    // Quiet hours go with the person to another time zone.
                    if (trouble == null && it.quiet.on && it.quiet.timezone != phone.timezone) change { same -> same }
                }
                failures = if (trouble is Told.NotReached) failures + 1 else 0
                val pause = when (trouble) {
                    null -> AGAIN_SECONDS
                    is Told.NotReached -> waitSeconds(failures).also { wait ->
                        _inside.update { it.copy(connection = Connection.NotReached(phone.now().plusSeconds(wait.toLong()), trouble.failure)) }
                    }
                    Told.ShutOut -> SHUT_OUT_SECONDS.also { _inside.update { it.copy(connection = Connection.ShutOut) } }
                    Told.Removed -> return@launch removed()
                    is Told.TooOld -> return@launch Unit.also { _stage.value = Stage.TooOld(trouble.message) }
                    is Told.Refused -> AGAIN_SECONDS.also { _inside.update { it.copy(connection = Connection.Trouble(trouble.message)) } }
                    Told.NotUnderstood -> AGAIN_SECONDS.also { _inside.update { it.copy(connection = Connection.Trouble(ODD)) } }
                }
                delay(pause.seconds)
            }
        }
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
        changes += 1
        viewModelScope.launch {
            try {
                changing.withLock { send(reading, what) }
            } finally {
                changes += 1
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
        try {
            withContext(io) { phone.keep(new) }
        } catch (_: IOException) {
            say("This phone couldn’t store that.")
        } catch (_: GeneralSecurityException) {
            say("This phone couldn’t store that.")
        }
    }

    /** Tells Score first. When nobody answers, the phone forgets all the same, and the person hears what is left to do. */
    fun unlink() {
        val reading = reading ?: return
        loop?.cancel()
        viewModelScope.launch {
            val told = reading.api.unlink()
            val isKnown = told is Told.Good || told == Told.Removed || told == Told.ShutOut
            forget()
            ready(if (isKnown) null else Ended("This phone forgot its link, but Score wasn’t reached. Remove the phone there too: Settings › Devices."))
        }
    }

    /** From "Removed", or when Score doesn't let this phone in: everything goes, then the camera. */
    fun linkAgain() {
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
        _inside.value = Inside()
        _hidesDetails.value = true
        withContext(io) { phone.forget() }
        old?.close()
    }

    private fun say(sentence: String) {
        notice?.cancel()
        notice = viewModelScope.launch {
            _inside.update { it.copy(notice = sentence) }
            delay(NOTICE_MS.milliseconds)
            _inside.update { it.copy(notice = null) }
        }
    }

    private companion object {
        const val NOTICE_MS = 6_000
        const val TAKE_BACK_MS = 4_000
        const val ODD = "Score said something this app doesn’t understand. An update may help."
    }
}
