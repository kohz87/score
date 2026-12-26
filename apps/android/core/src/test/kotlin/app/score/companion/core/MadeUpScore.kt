package app.score.companion.core

import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import app.score.companion.core.talk.messageIdOf
import java.time.Instant
import java.util.UUID
import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okio.Buffer

/** The phone's battery is out. */
class Died : Error()

/** What Score does by docs/APP-API.md: a key makes one message, and a key with another body is refused. `random`: what breaks on the way. */
class MadeUpScore(var random: Random?, private val now: () -> Long = { 0 }) : Road {
    class Made(val id: String, val chat: String, val text: String, val files: List<String>, val at: Long, val shared: String? = null)

    val made = mutableListOf<Made>()
    val files = mutableMapOf<String, ByteArray>()
    private val keys = mutableMapOf<String, Pair<String, String>>()

    /** What it says to an ask before it looks at it; null: it does what it should. */
    var says: (Ask) -> Attempt? = { null }
    var sent = 0

    private fun breaks(isBefore: Boolean): Attempt? = when (random?.nextInt(9)) {
        0 -> Attempt.Silence(Failure(Why.NO_ANSWER))
        1 -> Attempt.ShutOut
        2 -> throw Died()
        3 -> error(500, "internal")
        else -> null
    }

    override suspend fun ask(ask: Ask): Attempt {
        if (random?.nextInt(4) == 0) return Attempt.Silence(Failure(Why.NO_NETWORK))
        // From here on nobody but Score can say whether it came.
        ask.mayHaveArrived = true
        (says(ask) ?: breaks(true))?.let { return it }
        val answer = when {
            ask.path.endsWith("/hello") -> """{"api":1,"phone":{"id":"$PHONE","name":"x","approves":true}}"""
            ask.method == "GET" -> messages(ask.path.split('/')[4])
            ask.path.endsWith("/files") -> {
                val id = UUID.randomUUID().toString()
                files[id] = Buffer().also { ask.file!!.writeTo(it) }.readByteArray()
                """{"id":"$id"}"""
            }
            else -> {
                sent += 1
                val body = Json.parseToJsonElement(ask.json!!).jsonObject
                val key = body["key"]!!.jsonPrimitive.content
                val before = keys[key]
                if (before != null && before.first != ask.json) return error(409, "key_used")
                val brought = body["files"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty()
                if (before == null && brought.any { it !in files }) return error(400, "bad_request")
                if (before == null) {
                    keys[key] = ask.json to messageIdOf(PHONE, key)
                    made += Made(messageIdOf(PHONE, key), ask.path.split('/')[4], body["text"]!!.jsonPrimitive.content, brought, now(), body["shared"]?.jsonObject?.get("text")?.jsonPrimitive?.content)
                }
                """{"id":"${keys.getValue(key).second}","again":${before != null}}"""
            }
        }
        return breaks(false) ?: Attempt.Answer(200, true, answer)
    }

    private fun messages(chat: String): String {
        val all = made.filter { it.chat == chat }.reversed().take(50)
        val items = all.joinToString(",") { one ->
            """{"id":"${one.id}","agentId":null,"at":"${Instant.ofEpochMilli(one.at)}","writing":false,"parts":[{"kind":"text","text":${JsonPrimitive(one.text)}}]}"""
        }
        return """{"items":[$items],"before":null,"asOfSeq":1}"""
    }

    fun error(status: Int, code: String) = Attempt.Answer(status, true, """{"error":{"code":"$code","message":"No."}}""")
    override fun close() = Unit

    private companion object { const val PHONE = "5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77" }
}
