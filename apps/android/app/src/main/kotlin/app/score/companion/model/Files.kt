package app.score.companion.model

import android.graphics.Bitmap
import androidx.compose.runtime.mutableStateMapOf
import app.score.companion.core.api.FilePart
import app.score.companion.core.net.Told
import app.score.companion.files.shownPicture
import java.io.IOException
import java.io.OutputStream
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A file of a message. */
data class FileAt(val chatId: String, val messageId: String, val n: Int, val name: String) {
    constructor(chatId: String, messageId: String, part: FilePart) : this(chatId, messageId, part.n, part.name)
}

sealed interface Shot {
    data object Coming : Shot
    class There(val picture: Bitmap) : Shot
    class Not(val sentence: String) : Shot
}

/** Pictures and files of agents. Pictures are in memory only, the last few; a file goes where the person says, and nowhere else. */
class Files(private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val say: (String) -> Unit) {
    var reading: Reading? = null
    private val shots = mutableStateMapOf<FileAt, Shot>()
    private val order = ArrayDeque<FileAt>()
    private val jobs = mutableSetOf<Job>()

    fun shot(file: FileAt): Shot? = shots[file]

    fun load(file: FileAt) {
        val reading = reading ?: return
        if (shots[file].let { it != null && it !is Shot.Not }) return
        shots[file] = Shot.Coming
        order.remove(file)
        order.add(file)
        while (order.size > MOST) shots.remove(order.removeAt(0))
        jobs.removeAll { it.isCompleted }
        jobs += scope.launch {
            val shot = when (val told = reading.api.file(file.chatId, file.messageId, file.n)) {
                is Told.Good -> withContext(io) { shownPicture(told.value) }?.let(Shot::There) ?: Shot.Not("This phone can’t show it. Save it instead.")
                is Told.Trouble -> Shot.Not(sentenceOf(told))
            }
            if (file in shots) shots[file] = shot
        }
    }

    /** `open`: where the person wants it. */
    fun save(file: FileAt, open: () -> OutputStream?) {
        val reading = reading ?: return
        // It goes on when the person leaves meanwhile, for the file they made is there already.
        scope.launch {
            say("Saving “${file.name}”…")
            when (val told = reading.api.file(file.chatId, file.messageId, file.n)) {
                is Told.Good -> withContext(io) {
                    try {
                        open()?.use { it.write(told.value) } != null
                    } catch (_: IOException) {
                        false
                    } catch (_: SecurityException) {
                        false
                    }
                }.let { say(if (it) "Saved." else "The phone couldn’t write it there. What was made may be empty.") }
                is Told.Trouble -> say("${sentenceOf(told)} What was made is empty; you can delete it.")
            }
        }
    }

    /** Off the screen, or unlinked. */
    fun stop() {
        jobs.forEach(Job::cancel)
        jobs.clear()
        shots.keys.filter { shots[it] == Shot.Coming }.forEach { shots.remove(it); order.remove(it) }
    }

    fun forget() {
        stop()
        reading = null
        shots.clear()
        order.clear()
    }

    private companion object {
        const val MOST = 24
    }
}

fun sentenceOf(trouble: Told.Trouble): String = when (trouble) {
    is Told.Refused -> trouble.message
    is Told.TooOld -> trouble.message
    is Told.NotReached -> "Score wasn’t reached."
    Told.ShutOut, Told.Removed -> "Score doesn’t let this phone in."
    Told.NotUnderstood -> "Score said something this app doesn’t understand."
}
