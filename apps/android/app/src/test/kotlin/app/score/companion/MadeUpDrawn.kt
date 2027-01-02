package app.score.companion

import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Road
import app.score.companion.model.Files
import app.score.companion.model.Reading
import java.net.URLEncoder
import java.time.Instant
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope

/** What a reply names as pictures, given as docs/APP-API.md has it (`…/drawn/:n`). Another path, query or body ends the test. */
class MadeUpDrawn : Road {
    class Kept(val kind: String, val title: String, val bytes: ByteArray)
    val files = mutableMapOf<String, Kept>()
    val asked = mutableListOf<String>()
    /** So often it is busy first. */
    var busy = 0

    override suspend fun ask(ask: Ask): Attempt {
        check(ask.method == "GET" && ask.json == null && ask.file == null && ask.wantsFile) { "only asked for" }
        check(ask.mostBytes == 10L * 1024 * 1024)
        val place = Regex("/app/v1/(chats/[^/]+/messages/[^/]+|tasks/[^/]+)/drawn/(\\d{1,2})").matchEntire(ask.path) ?: error(ask.path)
        check(if (ask.path.startsWith("/app/v1/tasks/")) Regex("message=[^&]+").matches(ask.query.orEmpty()) else ask.query == null) { "${ask.query}" }
        asked += place.value.removePrefix("/app/v1/") + ask.query?.let { "?$it" }.orEmpty()
        if (busy-- > 0) return refused(429, "busy", "Score reads others now.")
        val one = files[place.groupValues[2]] ?: return refused(404, "not_found", "This file isn’t there any more.")
        return Attempt.Answer(200, false, "", one.bytes, null, mapOf("x-score-kind" to one.kind, "x-score-title" to URLEncoder.encode(one.title, "UTF-8").replace("+", "%20")))
    }
    private fun refused(status: Int, code: String, message: String) = Attempt.Answer(status, true, """{"error":{"code":"$code","message":"$message"}}""")
    override fun close() = Unit

    fun files(scope: CoroutineScope, io: CoroutineDispatcher, room: Long = 64_000_000) =
        Files(scope, io, room) { }.also { it.reading = Reading(Door(listOf(Address("10.0.0.1", 1)), null, { this }), { Instant.EPOCH }) }
}
