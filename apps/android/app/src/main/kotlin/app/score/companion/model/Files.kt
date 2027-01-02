package app.score.companion.model

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.score.companion.core.api.FilePart
import app.score.companion.core.api.NamedFile
import app.score.companion.core.net.Told
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.core.words.drawnOf
import app.score.companion.core.words.isTooMuch
import app.score.companion.files.shownPicture
import java.io.IOException
import java.io.OutputStream
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * A file of a message. `taskId`: it is the result of this task, which leads there also when its chat isn't shown on the phone. `isNamed`: its words name it as a
 * picture, and `n` counts only those.
 */
data class FileAt(val chatId: String, val messageId: String, val n: Int, val name: String, val taskId: String? = null, val isNamed: Boolean = false) {
    constructor(chatId: String, messageId: String, part: FilePart, taskId: String? = null) : this(chatId, messageId, part.n, part.name, taskId)
}

sealed interface Shot {
    data object Coming : Shot
    class There(val picture: Bitmap) : Shot
    /** No picture: a page or an SVG, which is drawn behind the walls. */
    class Page(val drawn: Drawn) : Shot
    class Not(val sentence: String) : Shot
}

/**
 * Pictures and files of agents. Pictures are in memory only: all that are on the screen, and of the others the last ones, up to `room`
 * bytes. A file goes where the person says, and nowhere else.
 */
class Files(private val scope: CoroutineScope, private val io: CoroutineDispatcher, private val room: Long = ROOM, private val say: (String) -> Unit) {
    var reading: Reading? = null
    private val shots = mutableStateMapOf<FileAt, Shot>()
    /** The one that was on the screen last stands last. */
    private val order = LinkedHashSet<FileAt>()
    /** On the screen now, and how often. Dropping one of these would only load it again, for ever. */
    private val held = HashMap<FileAt, Int>()
    private val jobs = mutableSetOf<Job>()

    fun shot(file: FileAt): Shot? = shots[file]

    /** The text that was opened last. */
    var paper by mutableStateOf<Paper?>(null)
        private set

    private suspend fun Reading.bytes(file: FileAt) = if (file.taskId != null) api.taskFile(file.taskId, file.messageId, file.n) else api.file(file.chatId, file.messageId, file.n)

    /** As text, whatever it is: a page of HTML is only read here, and never run. */
    fun read(file: FileAt) {
        val reading = reading ?: return
        if (paper?.let { it.file == file && it.trouble == null } == true) return
        paper = Paper(file)
        scope.launch {
            val now = when (val told = reading.bytes(file)) {
                is Told.Good -> withContext(io) { paperOf(file, told.value) }
                is Told.Trouble -> Paper(file, trouble = sentenceOf(told))
            }
            if (paper?.file == file) paper = now
        }
    }

    fun load(file: FileAt) {
        val reading = reading ?: return
        if (shots[file].let { it != null && it !is Shot.Not }) return
        shots[file] = Shot.Coming
        last(file)
        jobs.removeAll { it.isCompleted }
        jobs += scope.launch {
            val shot = if (file.isNamed) named(reading, file) else when (val told = reading.bytes(file)) {
                is Told.Good -> withContext(io) { shownPicture(told.value) }?.let(Shot::There) ?: Shot.Not("This phone can’t show it. Save it instead.")
                is Told.Trouble -> Shot.Not(sentenceOf(told))
            }
            if (file in shots) shots[file] = shot
            tidy()
        }
    }

    private suspend fun named(reading: Reading, file: FileAt): Shot {
        // Score reads four of these at once for all phones together, and says when it can't take one more.
        repeat(BUSY_TIMES) {
            val told = if (file.taskId != null) reading.api.taskNamed(file.taskId, file.messageId, file.n) else reading.api.named(file.chatId, file.messageId, file.n)
            when {
                told is Told.Good -> return withContext(io) { shotOf(told.value) } ?: Shot.Not("This phone can’t show it. Open Score to see it.")
                (told as Told.Trouble as? Told.Refused)?.code != "busy" -> return Shot.Not(sentenceOf(told))
            }
            delay(1.seconds)
        }
        return Shot.Not("Score is busy. Press to try again.")
    }

    /** By what it is, whatever its name says. */
    private fun shotOf(file: NamedFile): Shot? {
        if (file.kind == "picture") return shownPicture(file.bytes)?.let(Shot::There)
        val text = file.bytes.decodeToString()
        return when (file.kind) {
            "page" -> Drawn(DrawnKind.PAGE, file.title.ifEmpty { DrawnKind.PAGE.title }, text)
            "drawing" -> drawnOf("svg", text)?.takeIf { it.kind == DrawnKind.DRAWING && !isTooMuch(it) }?.let { Drawn(it.kind, file.title.ifEmpty { it.title }, text) }
            else -> null
        }?.let(Shot::Page)
    }

    fun hold(file: FileAt) {
        held.merge(file, 1, Int::plus)
        if (file in order) last(file)
    }

    fun release(file: FileAt) {
        held.computeIfPresent(file) { _, n -> if (n == 1) null else n - 1 }
        tidy()
    }

    private fun last(file: FileAt) {
        order.remove(file)
        order.add(file)
    }

    private fun sizeOf(file: FileAt): Long = when (val shot = shots[file]) {
        is Shot.There -> shot.picture.allocationByteCount.toLong()
        is Shot.Page -> 2L * shot.drawn.text.length
        else -> 0
    }

    private fun tidy() {
        var all = order.sumOf(::sizeOf)
        for (file in order.toList()) {
            if (all <= room) return
            val size = sizeOf(file)
            if (size == 0L || file in held) continue
            shots.remove(file)
            order.remove(file)
            all -= size
        }
    }

    /** `open`: where the person wants it. */
    fun save(file: FileAt, open: () -> OutputStream?) {
        val reading = reading ?: return
        // It goes on when the person leaves meanwhile, for the file they made is there already.
        scope.launch {
            say("Saving “${file.name}”…")
            when (val told = reading.bytes(file)) {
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
        paper = null
    }

    private companion object {
        /** Some ten pictures as large as the screen shows them. */
        const val ROOM = 64L * 1024 * 1024
        const val BUSY_TIMES = 5
    }
}

fun sentenceOf(trouble: Told.Trouble): String = when (trouble) {
    is Told.Refused -> trouble.message
    is Told.TooOld -> trouble.message
    is Told.NotReached -> "Score wasn’t reached."
    Told.ShutOut, Told.Removed -> "Score doesn’t let this phone in."
    Told.NotUnderstood -> "Score said something this app doesn’t understand."
}
