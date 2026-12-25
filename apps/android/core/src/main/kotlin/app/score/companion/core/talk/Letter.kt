package app.score.companion.core.talk

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/** A file of a message that waits; its bytes lie in the vault under `id`, closed with `key`. */
@Serializable
data class Enclosed(
    val id: String, val name: String, val type: String?, val size: Long, val isPicture: Boolean, val key: String,
    /** Score's id for it, once it is there. Stored before the message goes: the same message must always name the same files. */
    val upload: String? = null,
)

/** A message on its way. Its `key` is Score's means against making it twice, and stays the same however often it is sent. */
@Serializable
data class Letter(
    val key: String,
    val chatId: String,
    val text: String,
    /** When it was written, in milliseconds. */
    val at: Long,
    val topicId: String? = null,
    val home: Boolean = false,
    val files: List<Enclosed> = emptyList(),
    /** It may have arrived, and only the answer was lost. Then it can't be taken back; Score is asked with the same key. */
    val mayHaveArrived: Boolean = false,
    /** Score's sentence when it didn't take it. It waits for the person then, and what they wrote after it in this chat waits behind it. */
    val refused: String? = null,
)

@Serializable
private class Kept(val v: Int, val letters: List<Letter>)

internal object Letters {
    private val json = Json { ignoreUnknownKeys = true }

    fun toBytes(all: List<Letter>): ByteArray = json.encodeToString(Kept.serializer(), Kept(1, all)).encodeToByteArray()

    fun read(bytes: ByteArray?): List<Letter> = try {
        bytes?.let { json.decodeFromString<Kept>(it.decodeToString()) }?.takeIf { it.v == 1 }?.letters.orEmpty()
    } catch (_: SerializationException) {
        emptyList()
    } catch (_: IllegalArgumentException) {
        emptyList()
    }
}

/** The first of each chat goes; the others wait for it, also when it was refused. */
fun nextOf(all: List<Letter>): Letter? {
    val seen = HashSet<String>()
    return all.firstOrNull { seen.add(it.chatId) && it.refused == null }
}
