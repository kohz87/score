package app.score.companion.core.told

import app.score.companion.core.api.About
import app.score.companion.core.api.Notice
import app.score.companion.core.api.Standing
import app.score.companion.core.net.Mark
import app.score.companion.core.talk.News
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Something to show. `notice` null: Score only said that it waits, after so long a gap that nobody knows its words any more. */
class Ring(val id: String, val about: About, val kind: String, val notice: Notice?, val isQuiet: Boolean)

/** What happened to the notifications: the ledger to keep, and only then what to show and what to take down. */
class Step(val ledger: Ledger, val rings: List<Ring> = emptyList(), val over: List<String> = emptyList())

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
    /** `up`: its notification stands there, as far as the phone knows. `seq`: when it was told. */
    @Serializable
    data class Entry(val id: String, val kind: String, val about: About, val seq: Long, val up: Boolean)

    /** `FIRST`: this phone begins to tell; what waits already stands in the bell and doesn't ring. `MISSED`: Score couldn't say what was. */
    enum class Gap { NONE, FIRST, MISSED }

    val mark: Mark? get() = epoch?.let { Mark(it, seq) }
    val up: List<Entry> get() = entries.filter { it.up }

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
                over += now.up.filter { it.kind == WAITS && it.id !in stands }.map { it.id }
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
        val over = up.filter { it.kind == WAITS && it.seq <= asOf && it.id !in waiting }.map { it.id }
        return Step(without(over), over = over)
    }

    /** The person has seen these, or answered them here. */
    fun seen(isIt: (Entry) -> Boolean): Step = up.filter(isIt).map { it.id }.let { Step(without(it), over = it) }

    /** After a restart of the phone its notifications are gone. What still waits is shown again, without a sound; the rest was there once. */
    fun restarted(): Step = seen { it.kind != WAITS }.let { Step(it.ledger, it.ledger.up.map { one -> Ring(one.id, one.about, WAITS, null, true) }) }

    /** The oldest goes when there are too many, one that is over first. */
    private fun with(entry: Entry): Ledger {
        val all = entries + entry
        return copy(entries = if (all.size <= MOST) all else all - (all.firstOrNull { !it.up } ?: all.first()))
    }

    private fun without(ids: Collection<String>) = if (ids.isEmpty()) this else copy(entries = entries.map { if (it.up && it.id in ids) it.copy(up = false) else it })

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
