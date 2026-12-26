package app.score.companion.core.talk

import app.score.companion.core.api.withoutHidden
import kotlinx.serialization.Serializable

/** What the person says when they send only what another app gave: names of files are words of others too, and may not stand for theirs. */
const val LOOK_AT_THIS = "Look at this."

/** Score's own limit for words of others beside a message (`AppSharedSchema`), in bytes. */
const val LONGEST_SHARED = 16_384

/** Where it goes when the person presses Send. */
@Serializable
data class ShareTo(val chatId: String, val topicId: String? = null, val home: Boolean = false)

/**
 * Something that another app handed over with "Share to Score", and that the person hasn't sent. It is data of a stranger. `id` becomes the key
 * of its message, so that this very thing goes once, and never another in its place.
 */
@Serializable
data class Share(
    val id: String, val at: Long,
    /** What that app wrote; empty when it gave only files. */
    val text: String = "",
    val files: List<Enclosed> = emptyList(),
    /** What of it couldn't be taken, in words for the person. */
    val note: String? = null,
    /** The person's own words so far, and where to. */
    val words: String = "", val to: ShareTo? = null,
) {
    fun letter(words: String, to: ShareTo, now: Long) =
        Letter(id, to.chatId, words.trim().ifEmpty { LOOK_AT_THIS }, now, to.topicId, to.home, files, shared = text)

    companion object {
        /** One that was taken back; as a new thing, for another text under the old key would be refused. */
        fun of(letter: Letter, id: String) = Share(
            id, letter.at, letter.shared.orEmpty(), letter.files.map { it.copy(upload = null) },
            words = if (letter.text == LOOK_AT_THIS) "" else letter.text, to = ShareTo(letter.chatId, letter.topicId, letter.home),
        )
    }
}

/** The words of another app as one text: what it calls the thing above them, unless they say it already. Null: there are none. */
fun sharedWords(title: String?, all: List<String>): String? {
    val texts = all.map(::withoutHidden).filter(String::isNotEmpty).distinct()
    val name = withoutHidden(title.orEmpty())
    return (if (name.isEmpty() || texts.any { name in it }) texts else listOf(name) + texts).joinToString("\n\n").ifEmpty { null }
}

fun fitsBeside(shared: String) = shared.length <= LONGEST_SHARED && shared.encodeToByteArray().size <= LONGEST_SHARED
