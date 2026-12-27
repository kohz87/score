package app.score.companion.model

import app.score.companion.core.answer.Review
import app.score.companion.core.api.Approval
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.net.Door
import app.score.companion.core.net.Place
import app.score.companion.core.net.Told
import app.score.companion.core.talk.Talk
import java.time.Instant

/** So many messages come at first, and with each step up. */
const val PAGE = 30
/** What changed lately is nearly always among these. */
const val NEWEST = 8

/** The lists of Score that the four places show. */
enum class Part { AGENTS, HOME, WAITING, CHATS, TASKS }

/** Asks Score and puts the answers into what the app shows. It decides nothing about when. */
class Reading(private val door: Door, private val now: () -> Instant, val stream: Door? = null, private val files: Door = door, private val screens: Door = door) {
    constructor(doors: Doors, now: () -> Instant) : this(doors.asks, now, doors.stream, doors.files, doors.screens)

    val api = ScoreApi(door, files, screens)

    /** The answer as a change of what is shown, for much may happen to the rest while Score answers. */
    suspend fun one(part: Part): Told<Inside.() -> Inside> = when (part) {
        Part.AGENTS -> api.agents().then { all -> { copy(agents = all.items.associateBy { it.id }) } }
        Part.HOME -> api.home().then { home -> { copy(home = home) } }
        Part.WAITING -> api.waiting().then { all ->
            val at = now();
            { copy(waiting = all.items, waitingAt = at, waitingSeq = all.asOfSeq, reviews = Review.all(all.items.filterIsInstance<Approval>(), reviews)) }
        }
        Part.CHATS -> api.chats().then { all -> { copy(chats = all.items) } }
        Part.TASKS -> api.tasks().then { all -> { copy(tasks = all.items, check = all.check) } }
    }

    private fun <T> Told<T>.then(change: (T) -> Inside.() -> Inside): Told<Inside.() -> Inside> = when (this) {
        is Told.Good -> Told.Good(change(value))
        is Told.Trouble -> this
    }

    /** The newest of a chat. What it knows already it asks for only in part, unless something lies between. */
    suspend fun talk(key: ChatKey, known: Talk): Told<(Talk) -> Talk> {
        if (known.items.isNotEmpty()) {
            val few = api.messages(key.chatId, key.topicId, NEWEST)
            if (few !is Told.Good) return few as Told.Trouble
            val oldest = few.value.items.lastOrNull()?.id
            if (few.value.before == null || known.items.any { it.id == oldest }) return Told.Good { it.newest(few.value) }
        }
        return when (val page = api.messages(key.chatId, key.topicId, PAGE)) {
            is Told.Good -> Told.Good { it.newest(page.value) }
            is Told.Trouble -> page
        }
    }

    val place: Place get() = door.place ?: Place.HOME

    suspend fun lookAround() = door.lookAround()
    suspend fun close() {
        // Those that wait for an answer end with their connection.
        for (one in listOfNotNull(stream, files, screens, door).distinct()) one.close()
    }

    /** Nobody looks at a screen. */
    suspend fun closeScreens() { if (screens !== door) screens.close() }
}
