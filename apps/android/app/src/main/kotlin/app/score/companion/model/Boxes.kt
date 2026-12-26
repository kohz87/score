package app.score.companion.model

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.mutableStateListOf
import app.score.companion.core.keep.CantRead
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Note
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The box of words for a task: what `action` sends. */
fun boxOf(taskId: String, action: String) = "$OF_TASK$taskId $action"
private const val OF_TASK = "task "

/** What Score takes in one message. */
const val MOST_FILES = 10
const val LARGEST_FILE = 25L * 1024 * 1024

/** What the person is writing in one chat. It stays when the app locks. */
class Draft {
    val text = TextFieldState()
    val files = mutableStateListOf<Enclosed>()
}

/** A file or picture that was picked. */
class Picked(val name: String, val open: () -> Content)

/** Its bytes. A picture's are already without what it knew of its place. */
class Content(val name: String, val isPicture: Boolean, val from: InputStream)

/** A picture that can't be read can't be cleaned either, so it isn't sent. */
class NoPicture : IOException("No picture")

/**
 * All boxes to write in. On leaving, what stands in them goes into the sealed outbox, and comes back after another start; Android's own
 * store of a screen, which isn't sealed, gets none of it.
 */
class Boxes(
    private val phone: Phone, private val state: StateFlow<Inside>, private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val say: (String) -> Unit,
) {
    private val drafts = mutableMapOf<ChatKey, Draft>()
    private val replies = mutableMapOf<String, TextFieldState>()
    /** Until then the outbox may hold something that isn't in its box yet, and nothing is written over it. */
    private var isFilled = false

    fun draft(key: ChatKey): Draft = drafts.getOrPut(key, ::Draft)

    /** The answer to a question that the person writes themselves. */
    fun reply(questionId: String): TextFieldState = replies.getOrPut(questionId, ::TextFieldState)

    /** Once, when the outbox was read. What was typed meanwhile stands behind it. */
    fun fill() {
        if (isFilled) return
        isFilled = true
        for (note in phone.outbox.notes) draft(ChatKey(note.chatId, note.topicId)).let { it.text.put(joined(note.text, it.text)); it.files.addAll(0, note.files) }
        for ((id, text) in phone.outbox.answers) reply(id).let { it.put(joined(text, it)) }
        // The app ended before the answer came, perhaps before it could store its boxes.
        for (one in phone.outbox.comments) reply(one.box).let { if (it.text.isBlank()) it.put(one.text) }
    }

    fun joined(before: String, box: TextFieldState): String = when {
        box.text.isBlank() -> before
        before.isBlank() -> box.text.toString()
        else -> "$before\n${box.text}"
    }

    fun TextFieldState.put(words: String) { if (words != text.toString()) setTextAndPlaceCursorAtEnd(words) }

    suspend fun keep() {
        if (!isFilled) return
        troubleOf {
            phone.outbox.keep {
                val now = state.value
                // Answered elsewhere, or withdrawn: as soon as Score was read.
                val asked = now.waiting.mapTo(HashSet()) { it.id }.takeIf { now.readAt != null }
                drafts.map { (key, draft) -> Note(key.chatId, key.topicId, draft.text.text.toString(), draft.files.toList()) } to
                    replies.filter { (id, text) -> text.text.isNotBlank() && if (id.startsWith(OF_TASK)) now.has(id) else asked == null || id in asked }.mapValues { it.value.text.toString() }
            }
            // One whose words the person took out, or changed, isn't said again.
            phone.outbox.keepComments { one -> state.value.has(one.box) && replies[one.box]?.text?.trim()?.toString() == one.text }
        }?.let(say)
    }

    /** Words for a task stay as long as it is on the board, or nobody knows. */
    private fun Inside.has(box: String) = tasks?.any { box.startsWith("$OF_TASK${it.id} ") } ?: true

    fun answered(questionId: String) {
        replies.remove(questionId)
        scope.launch { keep() }
    }

    fun add(key: ChatKey, all: List<Picked>) {
        scope.launch {
            // What lies in the vault and isn't named in the outbox goes when that is opened.
            if (!phone.outbox.isOpen) return@launch say(checkNotNull(troubleOf { throw CantRead() }))
            val draft = draft(key)
            val room = MOST_FILES - draft.files.size
            if (all.size > room) say("One message takes $MOST_FILES files. The others weren’t added.")
            for (one in all.take(room)) when (val brought = withContext(io) { phone.vault.bring(one) }) {
                is Brought.Here -> draft.files.add(brought.file)
                is Brought.Not -> say(brought.sentence)
            }
            keep()
        }
    }

    fun remove(key: ChatKey, file: Enclosed) {
        draft(key).files.remove(file)
        scope.launch {
            keep()
            // First the list, or it could name a file that is gone.
            if (phone.outbox.notes.none { file in it.files }) withContext(io) { phone.vault.delete(file.id) }
        }
    }

    /** What stands in its box when this message comes back. Score may have forgotten its files meanwhile, so they go up anew. */
    fun with(letter: Letter): Note {
        val draft = draft(ChatKey(letter.chatId, letter.topicId))
        val names = letter.files.joinToString(", ") { it.name }
        return Note(letter.chatId, letter.topicId, joined(if (letter.text == names) "" else letter.text, draft.text), letter.files.map { it.copy(upload = null) } + draft.files)
    }

    fun putBack(letter: Letter) {
        val note = with(letter)
        draft(ChatKey(letter.chatId, letter.topicId)).run {
            text.put(note.text)
            files.clear()
            files.addAll(note.files)
        }
    }

    /** The outbox was emptied. */
    fun forget() {
        drafts.clear()
        replies.clear()
        isFilled = true
    }
}
