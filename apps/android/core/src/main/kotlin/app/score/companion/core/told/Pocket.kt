package app.score.companion.core.told

import app.score.companion.core.net.Door
import app.score.companion.core.net.Told
import app.score.companion.core.net.waitSeconds
import app.score.companion.core.talk.News
import app.score.companion.core.talk.listen
import java.io.IOException
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/** Where the ledger lies. `write` returns when it is stored, or throws an IOException; `read` too, when nobody can say it now. */
interface LedgerStore {
    fun read(): Ledger
    fun write(ledger: Ledger)
}

/** The place where the phone shows its notifications. */
interface Shade {
    /** How many more it can show. */
    val room: Int
    fun show(rings: List<Ring>)
    fun takeDown(ids: List<String>)

    /** There are more than it can show: one notification says how many there are in all. 0: that isn't so any more. `isLoud`: one of them is new. */
    fun count(all: Int, isLoud: Boolean)
}

/** The one owner of the ledger: the connection, the app and a button of a notification all go through it, one after the other. */
class Teller(private val store: LedgerStore, private val shade: Shade) {
    private val oneAtATime = Mutex()
    private var ledger: Ledger? = null
    private var stored: Ledger? = null
    /** What the held ones say, in memory only, and what the drawer was told last of how many there are. */
    private val words = HashMap<String, Ring>()
    private var counted: Int? = null

    suspend fun now(): Ledger = oneAtATime.withLock { current() }

    private fun current(): Ledger = ledger ?: store.read().also { ledger = it; stored = it }

    /**
     * What is over goes before it is written down, or a phone that dies in between would show it for ever. What is new is shown after: what
     * can't be stored isn't shown, and is told again by the next connection.
     */
    suspend fun step(go: (Ledger) -> Step) = oneAtATime.withLock {
        val asked = go(current())
        if (asked.over.isNotEmpty()) shade.takeDown(asked.over)
        // Only what has room is written down as shown.
        val step = if (asked.rings.isEmpty() && !asked.ledger.isShort) asked else asked.fit(shade.room, words)
        val before = stored
        // The number alone moves with every sign of life: that is no reason to write each time, for what comes twice is known by its id.
        if (before == null || step.ledger.entries != before.entries || step.ledger.epoch != before.epoch || step.ledger.gap != before.gap || step.ledger.seq - before.seq >= WORTH_WRITING) {
            store.write(step.ledger)
            stored = step.ledger
        }
        ledger = step.ledger
        if (step.rings.isNotEmpty()) shade.show(step.rings)
        val held = step.ledger.entries.filter { it.isHeld }.mapTo(HashSet()) { it.id }
        for (ring in asked.rings) words[ring.id] = ring
        words.keys.retainAll(held)
        count(step.ledger.more, asked.rings.any { it.id in held && !it.isQuiet })
    }

    private fun count(all: Int, isLoud: Boolean) {
        if (all != counted || isLoud) shade.count(all, isLoud)
        counted = all
    }

    /** The link is gone, or the person wants to hear nothing: it begins anew the next time. */
    suspend fun forget() = oneAtATime.withLock {
        shade.takeDown(current().open.map { it.id })
        words.clear()
        count(0, false)
        store.write(Ledger())
        ledger = Ledger()
        stored = ledger
    }

    private companion object { const val WORTH_WRITING = 200 }
}

/** The connection of a phone in the pocket. */
class Pocket(
    private val door: Door, private val teller: Teller, private val time: TimeSource = TimeSource.Monotonic,
    /** Score was heard. `true`: with something to tell, and the phone has to stay awake until it is shown. */
    private val awake: (Boolean) -> Unit = {},
) {
    private val hurry = Channel<Unit>(Channel.CONFLATED)

    /** There is a network again, or another one: whatever this waits for, it tries now. */
    fun hurry() { hurry.trySend(Unit) }

    /** Until Score says that it is over: `Removed` or `TooOld`. `onState`: whether Score is there. */
    suspend fun stay(onState: (Boolean) -> Unit = {}): Told.Trouble {
        var failures = 0
        while (true) {
            val from = time.markNow()
            val end = try {
                ending(hurry) { hear({ onState(true) }) { } }
            } catch (_: IOException) {
                // What this phone couldn't write down it hasn't shown, and Score tells it again.
                Told.NotUnderstood
            }
            onState(false)
            if (end == Told.Removed || end is Told.TooOld) return end as Told.Trouble
            // Null: something about the network changed, so this connection may be dead without knowing it.
            failures = if (end == null || (end is Told.Good && from.elapsedNow() >= LASTED)) 0 else failures + 1
            withTimeoutOrNull(waitOf(failures)) { hurry.receive() }
        }
    }

    /** One look: everything up to now, and then it hangs up. Null: that took too long. */
    suspend fun look(most: Duration = LOOK): Told<Unit>? = withTimeoutOrNull(most) {
        val done = Channel<Unit>(Channel.CONFLATED)
        ending(done) { hear({ }) { news -> if (news.any { it is News.Stands }) done.trySend(Unit) } } ?: Told.Good(Unit)
    }

    private suspend fun hear(opened: () -> Unit, heard: (List<News>) -> Unit): Told<Unit> =
        door.listen(teller.now().mark, opened, inPocket = true) { news, at ->
            awake(news.isNotEmpty())
            teller.step { it.take(news, at) }
            heard(news)
        }

    /** Null: `end` came first. */
    private suspend fun ending(end: Channel<Unit>, go: suspend CoroutineScope.() -> Told<Unit>): Told<Unit>? = coroutineScope {
        val going = async(block = go)
        select {
            going.onAwait { it }
            end.onReceive { going.cancelAndJoin(); null }
        }
    }

    companion object {
        private val LASTED = 60.seconds
        val LOOK = 40.seconds

        /** 1, 2, 4 … 60 seconds, and after ten of them every five minutes: each try costs battery, and a network that comes back hurries it. */
        fun waitOf(failures: Int): Duration = if (failures > 10) 5.minutes else waitSeconds(failures).seconds
    }
}
