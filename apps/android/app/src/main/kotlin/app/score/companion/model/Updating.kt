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
    data object Coming : Getting
    /** It is here, and it is the one. */
    data object Ready : Getting
    data object Saved : Getting
    data class Not(val sentence: String) : Getting
}

private const val ANOTHER = "What came isn’t the app that Score spoke of, so it was thrown away. Try again in a moment."
private const val STRANGE = "This file isn’t from whoever made this app, so it was thrown away. Don’t install it from anywhere else either; look at the file in Score’s folder."

/**
 * A newer app, from the person's own Score. It is looked at before it leaves this app's memory, and goes where the person says. The app installs
 * nothing: they open it themselves, and Android asks them and checks it once more.
 */
class Updating(private val phone: Phone, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope, private val io: CoroutineDispatcher) {
    var reading: Reading? = null
    private var file: Pair<Newest, ByteArray>? = null
    private var job: Job? = null

    /** For an app that is too old for all other questions. */
    fun look() {
        val reading = reading ?: return
        scope.launch {
            val told = reading.api.newest() as? Told.Good ?: return@launch
            // Unlinked meanwhile: another Score may have none.
            if (this@Updating.reading === reading) state.update { it.copy(newest = told.value?.takeIf(Newest::isNewer)) }
        }
    }

    fun get(newest: Newest) {
        val reading = reading ?: return
        if (job?.isActive == true) return
        now(Getting.Coming)
        job = scope.launch {
            val end = when (val told = reading.api.update()) {
                is Told.Trouble -> Getting.Not(sentenceOf(told))
                is Told.Good -> withContext(io) {
                    when {
                        !newest.isNewer || !newest.isThis(told.value) -> Getting.Not(ANOTHER)
                        !phone.isOwnApp(told.value, newest.build) -> Getting.Not(STRANGE)
                        else -> Getting.Ready.also { file = newest to told.value }
                    }
                }
            }
            now(end)
        }
    }

    /** `open`: where the person wants it. */
    fun save(open: () -> OutputStream?) {
        val (_, bytes) = file ?: return now(Getting.Not("The app was started anew meanwhile. Please get it again."))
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
            if (isThere) file = null
            now(if (isThere) Getting.Saved else Getting.Not("The phone couldn’t write it there. Is its storage full?"))
        }
    }

    private fun now(getting: Getting) = state.update { it.copy(getting = getting) }

    fun forget() {
        job?.cancel()
        reading = null
        file = null
    }
}
