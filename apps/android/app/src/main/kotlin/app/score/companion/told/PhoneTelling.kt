package app.score.companion.told

import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.Notification
import android.content.Context
import android.os.PowerManager
import android.os.SystemClock
import app.score.companion.core.api.lineOf
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Door
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.talk.POCKET_BEAT_SECONDS
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.LedgerStore
import app.score.companion.core.told.Pocket
import app.score.companion.core.told.Step
import app.score.companion.core.told.Teller
import app.score.companion.model.CameFor
import app.score.companion.model.Doors
import app.score.companion.model.Reading
import app.score.companion.model.TellState
import app.score.companion.model.Telling
import app.score.companion.model.doorsOf
import app.score.companion.model.pocketDoorOf
import java.io.IOException
import java.time.Instant
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

typealias Linked = Pair<LinkRecord, PhoneIdentity>

/** Tells the person while the app is in the pocket, by the way they chose. One for the whole process; the service, the job and the buttons all go through it. */
class PhoneTelling(
    private val context: Context, store: LedgerStore, private val link: () -> Linked?,
    private val doors: (Linked) -> Doors = { doorsOf(it.first, it.second) }, private val pocketDoor: (Linked) -> Door = { pocketDoorOf(it.first, it.second) },
) : Telling {
    private val awake = context.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "score:told").apply { setReferenceCounted(false) }
    val shade = AndroidShade(context) { awake.acquire(it.coerceAtLeast(AWAKE_MS)) }
    private val teller = Teller(store, shade)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** The service and the job never listen at the same time. */
    private val listening = Mutex()
    private val pressed = mutableSetOf<String>()
    @Volatile private var pocket: Pocket? = null
    @Volatile private var staying: Job? = null
    @Volatile private var heardAt = 0L
    @Volatile private var isThere = false

    override val state = MutableStateFlow(TellState())
    override val cameFor = MutableStateFlow<CameFor?>(null)
    override fun arrived() { cameFor.value = null }

    override var isLooking: Boolean
        get() = shade.isLooking
        set(value) { shade.isLooking = value }

    override fun look() {
        val power = context.getSystemService(PowerManager::class.java)
        state.value = TellState(
            mayShow = shade.mayShow, isHeldBack = !power.isIgnoringBatteryOptimizations(context.packageName),
            isForbidden = context.getSystemService(ActivityManager::class.java).isBackgroundRestricted,
        )
    }

    override fun follow(way: Way?) {
        look()
        if (way == Way.AT_ONCE || way == Way.NOW_AND_THEN) LookJob.plan(context) else LookJob.cancel(context)
        if (way == Way.AT_ONCE) StayService.start(context) else StayService.end(context)
        if (way == null || way == Way.NOT) scope.launch { forget() }
    }

    override suspend fun step(go: (Ledger) -> Step) = withContext(Dispatchers.IO) {
        // What can't be written down now is true again at the next reading.
        try { teller.step(go) } catch (_: IOException) { }
    }

    override suspend fun forget() {
        // Nothing may be written behind it, or a new link would find the old ledger.
        staying?.cancelAndJoin()
        withContext(Dispatchers.IO) { listening.withLock { try { teller.forget() } catch (_: IOException) { } } }
    }

    /** The quiet line of the connection, as it is now. The service may be started again at any time, and has to put it there each time. */
    @Synchronized fun line(): Notification = shade.line(isThere)

    @Synchronized private fun turned(isThere: Boolean) {
        this.isThere = isThere
        shade.showLine(isThere)
    }

    /** For the service: until it is ended, or Score says that it is over. */
    fun stay(onEnd: () -> Unit) {
        if (staying?.isActive == true) return
        heardAt = SystemClock.elapsedRealtime()
        staying = scope.launch {
            val linked = linked()
            if (linked != null && linked.first.way == Way.AT_ONCE) listening.withLock {
                val new = pocketOf(linked).also { pocket = it }
                try { over(new.stay(::turned)) } finally { pocket = null; isThere = false }
            }
            onEnd()
        }
    }

    val isStaying: Boolean get() = staying?.isActive == true

    fun leave() { staying?.cancel() }

    /** One look, for the job. True: Score was there, or somebody listens already. What this phone can't write down now it tells the next time. */
    suspend fun lookOnce(): Boolean = try { looked() } catch (_: IOException) { false }

    private suspend fun looked(): Boolean {
        if (pocket != null) return true
        val linked = linked() ?: return true
        if (linked.first.way == null || linked.first.way == Way.NOT) return true
        return listening.withLock {
            when (val told = pocketOf(linked).look()) {
                null -> false
                is Told.Good -> true
                is Told.Trouble -> over(told)
            }
        }
    }

    /** Removed in Score: what stands in the drawer goes. The link itself the app forgets when it is opened, for only there the person reads why. */
    private suspend fun over(told: Told.Trouble): Boolean {
        if (told == Told.Removed) try { teller.forget() } catch (_: IOException) { }
        return told == Told.Removed || told is Told.TooOld
    }

    /** Another network, or one that lets this app through again. */
    fun hurry() { pocket?.hurry() }

    /** From time to time, for while the phone sleeps no clock of the app runs: a connection that said nothing for two beats is made anew. */
    fun check() {
        if (pocket == null || SystemClock.elapsedRealtime() - heardAt < SILENT_MS) return
        awake.acquire(AWAKE_MS)
        hurry()
    }

    /** The phone started, or a new version of the app: its notifications are gone. */
    suspend fun started() {
        val way = linked()?.first?.way ?: return
        if (way != Way.NOT) step { it.restarted() }
        follow(way)
    }

    private fun linked(): Linked? = try { link() } catch (_: IOException) { null }

    private fun pocketOf(linked: Linked) = Pocket(pocketDoor(linked), teller, awake = { hasNews ->
        heardAt = SystemClock.elapsedRealtime()
        if (hasNews) awake.acquire(AWAKE_MS)
    })

    /** A no, or an answer that Score offered. A yes never comes here. Nothing is kept for later: what doesn't arrive now is not given. */
    internal suspend fun press(it: Carried) {
        if (context.getSystemService(KeyguardManager::class.java).isDeviceLocked) return shade.say(it, "Unlock the phone, then press again.")
        synchronized(pressed) { if (!pressed.add(it.id)) return }
        try {
            val linked = withContext(Dispatchers.IO) { linked() } ?: return shade.say(it, NOTHING)
            val reading = Reading(doors(linked), Instant::now)
            val told = try {
                withTimeoutOrNull(PRESS) {
                    when {
                        it.about.what == "approval" && it.answer == null -> reading.api.refuse(it.about.id)
                        it.about.what == "question" && it.answer != null -> reading.api.answer(it.about.id, it.answer)
                        else -> null
                    }
                }
            } finally { reading.close() }
            when {
                told is Told.Good -> step { all -> all.seen { one -> one.id == it.id } }
                told is Told.Refused -> shade.say(it, lineOf(told.message))
                told is Told.NotReached && told.failure.why == Why.NO_NETWORK -> shade.say(it, "This phone has no network. $NOTHING")
                else -> shade.say(it, "Score didn’t answer. Open it to see whether that counted.")
            }
        } finally { synchronized(pressed) { pressed.remove(it.id) } }
    }

    private companion object {
        const val NOTHING = "Nothing was answered."
        const val AWAKE_MS = 10_000L
        const val SILENT_MS = 2 * POCKET_BEAT_SECONDS * 1_000L + 30_000L
        /** Android gives a button ten seconds. */
        val PRESS = 8.seconds
    }
}
