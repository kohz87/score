package app.score.companion.core.talk

import app.score.companion.core.keep.CantRead
import app.score.companion.core.task.NewTask
import app.score.companion.core.task.TaskForm
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.UUID
import kotlinx.serialization.Serializable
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
    /** What another app gave: its words, empty when it gave only `files`. Null: all of this is the person's own. */
    val shared: String? = null,
)

/**
 * The id that Score gives the message of this key (docs/APP-API.md, "Sending"). By its words it can't be known: the same may have been written
 * before, and all that is shared without a word says "Look at this."
 */
fun messageIdOf(phoneId: String, key: String): String {
    val hash = MessageDigest.getInstance("SHA-256").digest("phone-send $phoneId $key".encodeToByteArray())
    hash[6] = (hash[6].toInt() and 0x0f or 0x80).toByte()
    hash[8] = (hash[8].toInt() and 0x3f or 0x80).toByte()
    return ByteBuffer.wrap(hash).run { UUID(long, long) }.toString()
}

/** What stands in the box of a chat and isn't sent. */
@Serializable
data class Note(val chatId: String, val topicId: String? = null, val text: String = "", val files: List<Enclosed> = emptyList()) {
    val isEmpty get() = text.isBlank() && files.isEmpty()
    fun isFor(letter: Letter) = chatId == letter.chatId && topicId == letter.topicId
}

/** A comment on a task that was sent and not answered yet. Said again, all of it has to be the same, or it would be a second one. */
@Serializable
data class Comment(val box: String, val key: String, val seen: String, val text: String)

/** All that the person wrote on this phone and that isn't in Score yet. */
@Serializable
data class Kept(
    val v: Int = 1, val letters: List<Letter> = emptyList(), val notes: List<Note> = emptyList(),
    /** Begun answers, by the id of the question. */
    val answers: Map<String, String> = emptyMap(),
    /** New tasks, and the one that is being written. */
    val tasks: List<NewTask> = emptyList(), val form: TaskForm? = null,
    val comments: List<Comment> = emptyList(),
    /** What another app handed over and the person hasn't sent. */
    val share: Share? = null,
) {
    val files: Set<String> get() = (letters.flatMap(Letter::files) + notes.flatMap(Note::files) + share?.files.orEmpty()).mapTo(HashSet(), Enclosed::id)
    fun toBytes(): ByteArray = json.encodeToString(serializer(), this).encodeToByteArray()

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        /** What isn't a whole one, or is from a newer app, isn't an empty one. */
        fun read(bytes: ByteArray): Kept = try {
            json.decodeFromString<Kept>(bytes.decodeToString()).also { if (it.v != 1) throw CantRead() }
        } catch (e: IllegalArgumentException) {
            throw CantRead(e)
        }
    }
}

/** The first of each chat; the others wait for it, also when it was refused. */
fun firstOfEach(all: List<Letter>): List<Letter> = all.distinctBy(Letter::chatId)

/** What goes next, when nothing is in its way. */
fun nextOf(all: List<Letter>): Letter? = firstOfEach(all).find { it.refused == null }
