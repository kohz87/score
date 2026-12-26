package app.score.companion.model

import app.score.companion.core.api.Newest
import app.score.companion.core.net.Told
import java.io.IOException
import java.io.OutputStream
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** How far the person is with a newer app. */
sealed interface Getting {
    /** What came and may be saved. It is known only together with the app that Score names (`withNewest`), so it is never taken for another. */
    val file: ByteArray? get() = null

    data object Coming : Getting
    /** It is here, and it is the one. */
    class Ready(override val file: ByteArray) : Getting
    data object Saved : Getting
    class Not(val sentence: String, override val file: ByteArray? = null) : Getting
}

/** What a look at the file of an app says. */
sealed interface Looked {
    data object Own : Looked
    /** This app, from the same hands, but its number isn't the one that Score read from the file's name, or isn't higher than this one's. */
    data class Numbered(val build: Long) : Looked
    data object Strange : Looked
}

/** Score says which app it has ready. How far the person was with another one says nothing of this one. */
fun Inside.withNewest(said: Newest?): Inside = said?.takeIf(Newest::isNewer).let { if (it == newest) this else copy(newest = it, getting = null) }

private const val ANOTHER = "What came isn’t the app that Score spoke of, so it was thrown away. Try again in a moment."
private const val STRANGE = "This file isn’t from whoever made this app, so it was thrown away. Don’t install it from anywhere else either; look at the file in Score’s folder."
private const val GONE = "This app isn’t here any more. Please get it again."
internal fun misnamed(newest: Newest, build: Long) =
    "The file in Score’s folder says number ${newest.build} in its name, but the app in it has number $build. It was thrown away. Give the file its right name: score-${newest.version}-$build.apk."

/**
 * A newer app, from the person's own Score. It is looked at before it leaves this app's memory, and goes where the person says. The app installs
 * nothing: they open it themselves, and Android asks them and checks it once more.
 */
class Updating(private val phone: Phone, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope, private val io: CoroutineDispatcher) {
    var reading: Reading? = null
    private var job: Job? = null

    /** For an app that is too old for all other questions. */
    fun look() {
        val reading = reading ?: return
        scope.launch {
            val told = reading.api.newest() as? Told.Good ?: return@launch
            // Unlinked meanwhile: another Score may have none.
            if (this@Updating.reading === reading) state.update { it.withNewest(told.value) }
        }
    }

    fun get(newest: Newest) {
        val reading = reading ?: return
        if (state.value.newest != newest || state.value.getting == Getting.Coming) return
        // Another one that was on its way counts no more.
        job?.cancel()
        now(newest, Getting.Coming)
        job = scope.launch {
            val end = when (val told = reading.api.update()) {
                is Told.Trouble -> Getting.Not(sentenceOf(told))
                is Told.Good -> withContext(io) {
                    when {
                        !newest.isNewer || !newest.isThis(told.value) -> Getting.Not(ANOTHER)
                        else -> when (val looked = phone.looksAt(told.value, newest.build)) {
                            Looked.Own -> Getting.Ready(told.value)
                            is Looked.Numbered -> Getting.Not(misnamed(newest, looked.build))
                            Looked.Strange -> Getting.Not(STRANGE)
                        }
                    }
                }
            }
            now(newest, end)
        }
    }

    /** `newest`: the one whose name the person was shown; null when the app was started anew meanwhile. `open`: where they want it. */
    fun save(newest: Newest?, open: () -> OutputStream?) {
        val bytes = state.value.takeIf { it.newest == newest }?.getting?.file ?: return state.update { it.copy(getting = Getting.Not(GONE)) }
        scope.launch {
            val isThere = withContext(io) {
                try {
                    open()?.use { it.write(bytes) } != null
                } catch (_: IOException) {
                    false
                } catch (_: SecurityException) {
                    false
                }
            }
            now(newest, if (isThere) Getting.Saved else Getting.Not("The phone couldn’t write it there. Is its storage full?", bytes))
        }
    }

    private fun now(newest: Newest?, getting: Getting) = state.update { if (it.newest == newest) it.copy(getting = getting) else it }

    fun forget() {
        job?.cancel()
        reading = null
    }
}
