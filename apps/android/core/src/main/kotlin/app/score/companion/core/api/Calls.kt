package app.score.companion.core.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** The calls of a connector's tool that one card is about (docs/APP-API.md, "Cards with calls"). Part A3 makes the yes from it. */
@Serializable
class Calls(
    /** `score`: whether these may be done. `server`: what the connector's own server asks about them. */
    val asks: String, val server: String, val tool: String, val calls: List<Call>, val yes: Yes? = null,
) {
    init { require(calls.size <= 1_000) { "too many" } }

    val isAskedByServer: Boolean get() = asks == "server"

    /** `open`: it still waits for an answer. `said`: the server's question about it, word for word. */
    @Serializable
    class Call(
        val n: Int, val open: Boolean, val names: List<Name> = emptyList(), val args: List<Argument> = emptyList(), val shown: String, val said: String? = null,
    ) { init { require(names.size <= 1_000 && args.size <= 1_000) { "too many" } } }

    /** A subject, a sender, a date: words of others, each in a place of its own. */
    @Serializable
    class Name(val what: String, val who: String? = null, @SerialName("when") val day: String? = null)

    @Serializable
    class Argument(val name: String, val value: String)

    /** What the server is told by a yes for this once. */
    @Serializable
    class Yes(val question: String, val answer: String, val sends: String)
}
