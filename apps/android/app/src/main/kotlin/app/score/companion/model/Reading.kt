package app.score.companion.model

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.net.Door
import app.score.companion.core.net.Place
import app.score.companion.core.net.Told
import java.time.Instant

private const val NEWEST = 12

/** Reads everything the four places show, one after the other over one connection. Later parts read by the stream instead. */
class Reading(private val door: Door, private val now: () -> Instant) {
    val api = ScoreApi(door)

    /** What is there now, or why not. What was read before stays on the screen meanwhile. */
    suspend fun all(before: Inside): Pair<Inside, Told.Trouble?> {
        var inside = before
        var odd: Told.Trouble? = null

        /** False: go no further, nobody is there. One list that Score refuses doesn't hide the others. */
        suspend fun <T> take(told: Told<T>, put: Inside.(T) -> Inside): Boolean {
            when (told) {
                is Told.Good -> inside = inside.put(told.value)
                is Told.Refused, Told.NotUnderstood -> odd = told as Told.Trouble
                is Told.Trouble -> {
                    odd = told
                    return false
                }
            }
            return true
        }

        val isWhole = take(api.hello()) { this } &&
            take(api.device()) { copy(device = it) } &&
            take(api.agents()) { all -> copy(agents = all.items.associateBy { it.id }) } &&
            take(api.home()) { copy(home = it) } &&
            take(api.waiting()) { copy(waiting = it.items) } &&
            take(api.chats()) { copy(chats = it.items) } &&
            take(api.tasks()) { copy(tasks = it.items) }
        val main = inside.home?.main
        if (isWhole && main != null) take(api.messages(main.chatId, main.topicId, NEWEST)) { copy(messages = it.items.reversed()) }
        if (odd == null) inside = inside.copy(readAt = now(), connection = Connection.Here(door.place ?: Place.HOME))
        return inside to odd
    }

    suspend fun lookAround() = door.lookAround()
    suspend fun close() = door.close()
}
