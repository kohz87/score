package app.score.companion.core.told

import app.score.companion.core.api.About
import app.score.companion.core.api.Notice
import app.score.companion.core.api.Standing
import app.score.companion.core.net.Mark
import app.score.companion.core.talk.News
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Something to show. `notice` null: Score only said that it waits, after so long a gap that nobody knows its words any more. */
class Ring(val id: String, val about: About, val kind: String, val notice: Notice?, val isQuiet: Boolean) {
    fun quietly() = Ring(id, about, kind, notice, true)
}

/** What happened to the notifications: the ledger to keep, and only then what to show and what to take down. */
class Step(val ledger: Ledger, val rings: List<Ring> = emptyList(), val over: List<String> = emptyList()) {
    /**
     * Android shows only so many notifications, and says nothing of those it leaves out. With room for `room` more, the rest is held: written
     * down as such, counted in one notification, and shown without a sound as soon as another one goes. What waits for an answer comes first.
     * `words`: what those said that were held before.
     */
    fun fit(room: Int, words: Map<String, Ring> = emptyMap()): Step {
        val held = ledger.entries.filter { it.isHeld }
        if (rings.size <= room && held.isEmpty()) return this
        val shown = (rings + held.map { one -> words[one.id]?.quietly() ?: Ring(one.id, one.about, one.kind, null, true) })
            .sortedBy { it.kind != Ledger.WAITS }.take(maxOf(room, 0))
        val (here, new) = shown.mapTo(HashSet()) { it.id } to rings.mapTo(HashSet()) { it.id }
        val all = ledger.entries.map { if (it.id in here) it.copy(up = true, isHeld = false) else if (it.id in new) it.copy(up = false, isHeld = true) else it }
        return Step(ledger.copy(entries = all), shown, over)
    }
}

/**
 * What this phone has told the person, by id and without a word of it. An id is written down before it rings, so a phone that dies in
 * between has told it at most once, and never twice. With it stands the number in Score's log up to which everything was told.
 */
@Serializable
data class Ledger(
    val epoch: String? = null, val seq: Long = 0, val entries: List<Entry> = emptyList(),
    /** Until Score says next what stands: something before `seq` may be missing. */
    val gap: Gap = Gap.FIRST,
) {
    /** `up`: its notification stands there, as far as the phone knows. `isHeld`: there was no room for it yet. `seq`: when Score told it. */
    @Serializable
    data class Entry(val id: String, val kind: String, val about: About, val seq: Long, val up: Boolean, val isHeld: Boolean = false) {
        val isOpen: Boolean get() = up || isHeld
    }

    /** `FIRST`: this phone begins to tell; what waits already stands in the bell and doesn't ring. `MISSED`: Score couldn't say what was. */
    enum class Gap { NONE, FIRST, MISSED }

    val mark: Mark? get() = epoch?.let { Mark(it, seq) }
    /** Nobody has seen or answered these yet. */
    val open: List<Entry> get() = entries.filter { it.isOpen }
    val isShort: Boolean get() = entries.any { it.isHeld }

    /** How many there are in all when there are more than the drawer shows, else 0. What is finished or was said counts only while it is held. */
    val more: Int get() = if (isShort) entries.count { it.isHeld || (it.isOpen && it.kind == WAITS) } else 0

    /** What belongs together, with the mark behind it. */
    fun take(news: List<News>, at: Mark): Step {
        var now = copy(epoch = at.epoch, seq = at.seq)
        val rings = mutableListOf<Ring>()
        val over = mutableListOf<String>()
        for (one in news) when (one) {
            News.Anew -> if (now.gap == Gap.NONE) now = now.copy(gap = Gap.MISSED)
            is News.Told -> if (now.entries.none { it.id == one.notice.id }) {
                now = now.with(one.notice.run { Entry(id, kind, about, at.seq, true) })
                rings += one.notice.run { Ring(id, about, kind, this, quiet) }
            }
            is News.Stands -> {
                val stands = one.standing.items.mapTo(HashSet()) { it.id }
                over += now.open.filter { it.kind == WAITS && it.id !in stands }.map { it.id }
                now = now.without(over)
                if (now.gap != Gap.NONE) {
                    val isFirst = now.gap == Gap.FIRST
                    val unknown = one.standing.unknownTo(now)
                    now = unknown.fold(now) { all, it -> all.with(Entry(it.id, WAITS, it.about, at.seq, !isFirst)) }.copy(gap = Gap.NONE)
                    if (!isFirst) rings += unknown.map { Ring(it.id, it.about, WAITS, null, one.standing.quiet) }
                }
            }
            else -> Unit
        }
        return Step(now, rings.filter { it.id !in over }, over)
    }

    /** The app has read itself what waits, as it was at `asOf`. What was told after that isn't in it yet. */
    fun read(waiting: Set<String>, asOf: Long): Step {
        val over = open.filter { it.kind == WAITS && it.seq <= asOf && it.id !in waiting }.map { it.id }
        return Step(without(over), over = over)
    }

    /** The person has seen these, or answered them here. */
    fun seen(isIt: (Entry) -> Boolean): Step = open.filter(isIt).map { it.id }.let { Step(without(it), over = it) }

    /** After a restart of the phone its notifications are gone. What still waits is shown again, without a sound; the rest was there once. */
    fun restarted(): Step = seen { it.kind != WAITS }.ledger.let { left ->
        val new = left.copy(entries = left.entries.map { if (it.isHeld) it.copy(up = true, isHeld = false) else it })
        Step(new, new.open.map { Ring(it.id, it.about, WAITS, null, true) })
    }

    /** The oldest goes when there are too many, one that is over first. */
    private fun with(entry: Entry): Ledger {
        val all = entries + entry
        return copy(entries = if (all.size <= MOST) all else all - (all.firstOrNull { !it.isOpen } ?: all.first()))
    }

    private fun without(ids: Collection<String>) = if (ids.isEmpty()) this else copy(entries = entries.map { if (it.isOpen && it.id in ids) it.copy(up = false, isHeld = false) else it })

    fun toBytes(): ByteArray = json.encodeToString(serializer(), this).encodeToByteArray()

    companion object {
        const val WAITS = "waits"
        /** Far more than Score tells again after a connection that broke. */
        const val MOST = 1_000
        private val json = Json { ignoreUnknownKeys = true }

        /** What can't be read begins anew: then what waits doesn't ring once more. */
        fun read(bytes: ByteArray?): Ledger = try {
            bytes?.let { json.decodeFromString(serializer(), it.decodeToString()) } ?: Ledger()
        } catch (_: IllegalArgumentException) {
            Ledger()
        }
    }
}

private fun Standing.unknownTo(ledger: Ledger): List<Standing.One> {
    val known = ledger.entries.mapTo(HashSet()) { it.id }
    return items.filter { known.add(it.id) }
}
