package app.score.companion.model

import androidx.compose.runtime.mutableStateListOf
import app.score.companion.core.note.Change
import app.score.companion.core.note.NoteDraft
import app.score.companion.core.note.NotePicture
import app.score.companion.core.note.NoteText
import app.score.companion.core.note.PICTURE
import app.score.companion.core.note.Placed
import app.score.companion.core.note.cutTo
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Share
import app.score.companion.files.forNote
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okio.Buffer

/** What comes to notes from outside: pictures of the picker, the camera, the clipboard or the keyboard, and what other apps share. Painted anew, into the sealed vault. */
class NoteComing(scope: CoroutineScope, private val phone: Phone, private val saving: NoteSaving, private val io: CoroutineDispatcher, private val busy: MutableList<String>, private val say: (String) -> Unit) {
    private val jobs = Jobs(scope)
    /** The notes for which a picture is being painted anew. */
    val adding = mutableStateListOf<String>()

    /** From Android's picker, the camera, the clipboard or the keyboard. */
    fun put(one: WrittenNote, all: List<Picked>) {
        jobs.launch { for (picked in all) if (!put(one, picked)) break }
    }

    /** False: the next one would fare no better. */
    private suspend fun put(one: WrittenNote, picked: Picked): Boolean {
        val file = bring(picked, one.draft.id) ?: return phone.drafts.cantRead.value.not()
        val page = one.page
        if (page == null) {
            withContext(io) { phone.drafts.vault.delete(file.id) }
            say("The note was closed before the picture was ready. Add it again.")
            return false
        }
        page.put(pictureOf(file))
        one.keep()
        return true
    }

    private fun pictureOf(file: Enclosed) = NotePicture(type = file.type.orEmpty(), bytes = file.size, file = file)

    /** Into the vault, painted anew. Null: the person was told why not. */
    private suspend fun bring(picked: Picked, about: String): Enclosed? {
        if (!phone.drafts.open()) return null.also { say("This phone can’t read what waits to be saved, so no picture can be added now.") }
        adding += about
        val brought = try { withContext(io) { phone.drafts.vault.bring(picked) } } finally { adding -= about }
        return when (brought) {
            is Brought.Here -> brought.file.run { copy(type = if (name.endsWith(".png")) "image/png" else "image/jpeg") }
            is Brought.Not -> null.also { say(brought.sentence) }
        }
    }

    /** What another app handed over becomes a note. `words`: what the person wrote to it. It leaves the sheet only when the note is kept. */
    fun take(share: Share, words: String, folder: String, then: (String) -> Unit) {
        if (share.id in busy) return
        busy += share.id
        jobs.launch {
            try {
                val files = share.files.map { file ->
                    bring(forNote(file.name) { Buffer().also { phone.vault.copy(file.id, file.key, it) }.readByteArray() }, share.id) ?: return@launch
                }
                val own = words.trim()
                val isTitle = own.isNotEmpty() && own.length <= LONGEST_NAME && '\n' !in own
                val title = if (isTitle) own else share.text.lineSequence().map(String::trim).firstOrNull(String::isNotEmpty)?.cutTo(LONGEST_NAME) ?: "Shared picture"
                val text = listOf(if (isTitle) "" else own, share.text).filter(String::isNotEmpty).joinToString("\n\n")
                // Two lines of --- at the start would be the note's properties.
                val start = NoteText(if (text.startsWith("---")) "\n$text" else text)
                val all = files.fold(start) { note, file -> (if (note.text.isEmpty()) note else note + NoteText("\n\n")) + NoteText("$PICTURE", listOf(Placed(0, pictureOf(file)))) }
                val one = saving.add(NoteDraft(UUID.randomUUID().toString(), title = title, folder = folder, changes = listOf(Change(0, 0, all))))
                if (!saving.keep(one)) { saving.drop(one); return@launch say("This phone couldn’t store the note, so what you shared stays here. Is its storage full?") }
                saving.show(one)
                saving.send(one)
                // Were the app to end here, it would stand in both places; the other way round it could be in none.
                try { phone.outbox.dropShare(share.id) } catch (_: IOException) { }
                then(one.draft.id)
            } finally {
                busy -= share.id
            }
        }
    }

    suspend fun forget() = jobs.end()

    private companion object {
        /** As a title; longer words are the text. */
        const val LONGEST_NAME = 60
    }
}
