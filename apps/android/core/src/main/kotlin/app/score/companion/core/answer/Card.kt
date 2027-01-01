package app.score.companion.core.answer

import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.link.canonical
import app.score.companion.core.link.sha256

// What the finger says yes to. The other side of this file is apps/server/src/phone/proofs.ts.

internal fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
internal fun canonicalOf(purpose: String, fields: List<String>) = canonical(purpose, *fields.map(String::encodeToByteArray).toTypedArray())

/** Not there, or there: an empty text is something else than none. */
internal fun maybe(text: String?) = if (text == null) "0" else "1$text"

/** Made from what stands on the screen, never from the digest that came with it. */
fun digestOf(card: Approval): String {
    val above = card.run { listOf(id, agentId, agentName, title, command, at, until.orEmpty(), chatId.orEmpty()) }
    val list = card.list ?: return hex(sha256(canonicalOf("score approval card v1", above + card.lines)))
    return hex(sha256(canonicalOf("score approval list v1", above + "${card.lines.size}" + card.lines + fieldsOf(list))))
}

private fun fieldsOf(list: Calls): List<String> = buildList {
    add(list.asks); add(list.server); add(list.tool)
    add("${list.calls.size}")
    for (call in list.calls) {
        add("${call.n}"); add(if (call.open) "1" else "0"); add(call.shown); add(maybe(call.said))
        add("${call.names.size}")
        for (name in call.names) { add(name.what); add(maybe(name.who)); add(maybe(name.day)) }
        add("${call.args.size}")
        for (one in call.args) { add(one.name); add(one.value) }
    }
    when (val yes = list.yes) {
        null -> add("0")
        else -> { add("1"); add(yes.question); add(yes.answer); add(yes.sends) }
    }
}

/** A yes to this card, on this phone, and of a list to these calls. `covers`: it is the wider one, for the rest of the job, to exactly these words. */
class Yes(val approvalId: String, val digest: String, val ticked: List<Int>?, val covers: String? = null) {
    fun bytes(phoneId: String): ByteArray {
        val card = listOf(phoneId, approvalId, digest)
        return when {
            covers != null -> canonicalOf("score approve for job v1", card + covers)
            ticked != null -> canonicalOf("score approve calls v1", card + ticked.map(Int::toString))
            else -> canonicalOf("score approve v1", card)
        }
    }
}

/** Every text that the person has to see. */
private fun textsOf(card: Approval): List<String> = buildList {
    add(card.agentName); add(card.title); add(card.command); addAll(card.lines)
    card.list?.let { list ->
        add(list.server); add(list.tool)
        list.yes?.let { add(it.question); add(it.answer); add(it.sends) }
        for (call in list.calls) {
            add(call.shown); add(call.said.orEmpty())
            for (name in call.names) { add(name.what); add(name.who.orEmpty()); add(name.day.orEmpty()) }
            for (one in call.args) { add(one.name); add(one.value) }
        }
    }
}

/**
 * Signs that nobody sees, or that turn the text around: with one of them a card could say something else than it shows (decision 224).
 * Java doesn't know Unicode's own list of those that programs leave out, so it stands here.
 */
private val DISGUISE = Regex(
    "[\\p{C}\\p{Zl}\\p{Zp}\\u2800\\u034F\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F\\u3164\\uFFA0\\uFE00-\\uFE0F" +
        "\\x{1BCA0}-\\x{1BCA3}\\x{1D173}-\\x{1D17A}\\x{E0000}-\\x{E0FFF}&&[^\\n\\t]]",
)
fun hasDisguise(text: String): Boolean = DISGUISE.containsMatchIn(text)

private const val ELSEWHERE = "This phone can’t show all of it as it is. Answer it in Score on the web."

/** What the yes for the rest of the job covers, where this phone may give it after it was read. Null: it isn't offered. */
fun jobWords(card: Approval): String? =
    card.forJob?.takeIf { card.list == null && it.isNotBlank() && !hasDisguise(it) && whyNotHere(card) == null }

/** Why this phone may only refuse it, as a sentence for the person; null: it may say yes after it was read. */
fun whyNotHere(card: Approval): String? = when {
    card.onlyInScore != null -> card.onlyInScore
    // Something is in the card that this app doesn't draw: a newer Score, or somebody in between.
    digestOf(card) != card.digest -> ELSEWHERE
    textsOf(card).any(::hasDisguise) -> ELSEWHERE
    card.list != null && card.list.asks !in listOf("score", "server") -> ELSEWHERE
    card.list != null && card.list.calls.none { it.open } -> "Nothing of it waits any more."
    else -> null
}
