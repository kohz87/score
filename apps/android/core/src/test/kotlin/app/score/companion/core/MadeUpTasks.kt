package app.score.companion.core

import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Road
import app.score.companion.core.net.Why
import java.time.Instant
import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/** What Score does with tasks by docs/APP-API.md. An ask may be lost, may come much later, and its answer may be lost. */
class MadeUpTasks(var random: Random?, private val now: () -> Long) : Road {
    class One(val id: String, val key: String, val title: String, val madeAt: Long) {
        var column = "todo"
        var changedAt = madeAt
        var starts = mutableListOf<Long>()
        val comments = mutableListOf<String>()
    }

    val made = mutableListOf<One>()
    private val keys = mutableMapOf<String, Pair<String, String>>()
    private val onTheWay = mutableListOf<Ask>()

    override suspend fun ask(ask: Ask): Attempt {
        val random = random
        if (random?.nextInt(4) == 0) return Attempt.Silence(Failure(Why.NO_NETWORK))
        ask.mayHaveArrived = true
        when (random?.nextInt(8)) {
            0 -> return Attempt.Silence(Failure(Why.NO_ANSWER))
            1 -> return error(500, "internal")
            2 -> {
                onTheWay += ask
                return Attempt.Silence(Failure(Why.NO_ANSWER))
            }
            3 -> throw Died()
        }
        val answer = does(ask)
        return when (random?.nextInt(6)) {
            0 -> Attempt.Silence(Failure(Why.NO_ANSWER))
            1 -> throw Died()
            else -> answer
        }
    }

    /** What was held up somewhere arrives after all. */
    fun arrives() {
        val all = onTheWay.toList()
        onTheWay.clear()
        all.forEach(::does)
    }

    private fun does(ask: Ask): Attempt {
        ask.answeredAt = now()
        if (ask.method == "GET") return Attempt.Answer(200, true, """{"items":[${made.joinToString(",", transform = ::card)}]}""")
        val body = Json.parseToJsonElement(ask.json!!).jsonObject
        fun text(name: String, of: JsonObject = body) = (of[name] as? JsonPrimitive)?.contentOrNull
        val key = checkNotNull(text("key"))
        val now = now()
        keys[key]?.let { (json, id) -> return if (json == ask.json) sent(id, true) else error(409, "key_used") }
        val id = if (ask.path.endsWith("/tasks")) {
            val begins = body.getValue("when").jsonObject
            val until = listOfNotNull(text("notAfter"), text("at", begins)).map { Instant.parse(it).toEpochMilli() }
            if (until.any { it <= now }) return error(409, "too_late")
            One("t${made.size}", key, checkNotNull(text("title")), now).also {
                made += it
                if (text("kind", begins) == "now") begin(it)
            }.id
        } else {
            val task = made.single { it.id == ask.path.split('/')[4] }
            // A comment moves nothing, so it is taken whenever it comes, and changes when the task was changed.
            if (text("action") == "comment") { task.comments += checkNotNull(text("text")); move(task, task.column) }
            else if (Instant.parse(text("seen")).toEpochMilli() != task.changedAt) return error(409, "changed")
            when (text("action")) {
                "start" -> begin(task)
                "stop" -> move(task, "todo")
                "complete" -> move(task, "done")
            }
            task.id
        }
        keys[key] = checkNotNull(ask.json) to id
        return sent(id, false)
    }

    private fun begin(task: One) {
        check(task.column == "todo")
        task.starts += now()
        move(task, "doing")
    }

    /** Every change has a moment of its own, as in Score. */
    fun move(task: One, column: String) {
        task.column = column
        task.changedAt = maxOf(now(), task.changedAt + 1)
    }

    private fun card(task: One) = task.run {
        """{"id":"$id","key":"T-$id","title":${JsonPrimitive(title)},"column":"$column","agentId":null,"chatId":null,"note":null,"changedAt":"${Instant.ofEpochMilli(changedAt)}"}"""
    }

    private fun sent(id: String, again: Boolean) = Attempt.Answer(200, true, """{"id":"$id","again":$again}""")
    private fun error(status: Int, code: String) = Attempt.Answer(status, true, """{"error":{"code":"$code","message":"No."}}""")
    override fun close() = Unit
}
