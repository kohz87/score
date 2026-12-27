package app.score.companion.model

import androidx.compose.runtime.mutableStateMapOf
import app.score.companion.core.keep.Vault
import app.score.companion.core.net.Told
import app.score.companion.core.note.NoteDraft
import app.score.companion.core.note.NotePicture
import app.score.companion.files.shownPicture
import java.io.IOException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okio.Buffer

/** The pictures inside notes, in memory only: the last ones that were shown, up to `room` bytes. */
class NotePictures(private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val vault: () -> Vault, private val room: Long = 64L * 1024 * 1024) {
    var reading: Reading? = null

    /** One picture in one note. Which one it is counts in the note, for two may be of the same kind and size. */
    private data class Key(val path: String?, val n: Int, val type: String, val bytes: Long, val file: String?)
    private class Held(val shot: Shot.There, val bytes: ByteArray) { val size get() = shot.picture.allocationByteCount.toLong() + bytes.size }
    private val shots = mutableStateMapOf<Key, Shot>()
    private val held = LinkedHashMap<Key, Held>()
    private val jobs = HashSet<Job>()

    private fun keyOf(draft: NoteDraft, picture: NotePicture) = picture.file.let { if (it != null) Key(null, 0, picture.type, picture.bytes, it.id) else Key(draft.path ?: draft.from, picture.n, picture.type, picture.bytes, null) }

    fun shot(draft: NoteDraft, picture: NotePicture): Shot? = shots[keyOf(draft, picture)]

    /** It is on the screen. `isAgain`: the person asks once more. */
    fun load(draft: NoteDraft, picture: NotePicture, isAgain: Boolean = false) {
        val key = keyOf(draft, picture)
        val known = shots[key]
        if (known is Shot.Coming || known is Shot.There || known is Shot.Not && !isAgain) return
        shots[key] = Shot.Coming
        val job = scope.launch {
            val told = bytes(draft, picture)
            val bytes = (told as? Told.Good)?.value
            val shown = bytes?.let { withContext(io) { shownPicture(it) } }
            if (bytes == null || shown == null) {
                shots[key] = Shot.Not(if (told is Told.Trouble) sentenceOf(told) else "This phone can’t show this picture.")
                return@launch
            }
            val there = Shot.There(shown)
            shots[key] = there
            held[key] = Held(there, bytes)
            var all = held.values.sumOf { it.size }
            for ((old, one) in held.toList()) {
                if (all <= room || old == key) break
                held -= old
                shots -= old
                all -= one.size
            }
        }
        jobs += job
        job.invokeOnCompletion { jobs -= job; if (it != null && shots[key] is Shot.Coming) shots -= key }
    }

    private suspend fun bytes(draft: NoteDraft, picture: NotePicture): Told<ByteArray> {
        val file = picture.file
        if (file != null) return withContext(io) {
            try { Told.Good(Buffer().also { vault().copy(file.id, file.key, it) }.readByteArray()) } catch (_: IOException) { Told.Refused("lost", "This phone can’t read this picture any more.") }
        }
        val path = draft.path ?: draft.from ?: return Told.NotUnderstood
        val api = reading?.api?.notes ?: return Told.NotUnderstood
        return api.picture(path, draft.etag, picture.n)
    }

    /** Of one that was shown here, also when the note doesn't have it any more. */
    fun bytesOf(picture: NotePicture): ByteArray? = held.entries.filter { (key, _) -> key.file == null && key.type == picture.type && key.bytes == picture.bytes }.map { it.value.bytes }.singleOrNull()

    fun forget() {
        jobs.toList().forEach(Job::cancel)
        reading = null
        shots.clear()
        held.clear()
    }
}
