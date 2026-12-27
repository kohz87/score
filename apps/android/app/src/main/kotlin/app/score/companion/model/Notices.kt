package app.score.companion.model

import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** One sentence at the bottom of the screen, for a while. The next one takes its place. */
class Notices(private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope) {
    private var now: Job? = null

    fun say(sentence: String) {
        now?.cancel()
        now = scope.launch {
            state.update { it.copy(notice = sentence) }
            delay(6.seconds)
            state.update { it.copy(notice = null) }
        }
    }
}
