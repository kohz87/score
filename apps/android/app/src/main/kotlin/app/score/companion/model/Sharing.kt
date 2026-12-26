package app.score.companion.model

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.task.Begins
import app.score.companion.core.task.LONGEST_TITLE
import app.score.companion.core.task.TaskForm
import app.score.companion.core.task.WhenForm
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the person says to the thing that another app handed over, and where they want it. Null: they chose nothing, so it is the main agent. */
class ShareBox {
    val words = TextFieldState()
    var to by mutableStateOf<ShareTo?>(null)
}

/** It was sent, and this is what stands there until the person closes it. `key`: of its message. */
data class SharedTo(val key: String, val to: ShareTo, val name: String)

/** The thing that another app handed over. It waits here for the person's press; without one it goes nowhere. */
class Sharing(
    private val phone: Phone, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope, private val tasks: NewTasks,
    private val say: (String) -> Unit, private val wake: () -> Unit,
) {
    val box = ShareBox()
    private var shown: String? = null

    fun watch() {
        scope.launch { phone.outbox.share.collect(::show) }
    }

    private fun show(now: Share?) {
        // Its words in the box are newer than those that were stored.
        if (now != null && now.id == shown) return
        if (now != null && shown != null) say("What you shared before this wasn’t sent.")
        shown = now?.id
        box.words.setTextAndPlaceCursorAtEnd(now?.words.orEmpty())
        box.to = now?.to
        state.update { it.copy(share = now, sharedTo = if (now == null) it.sharedTo else null) }
    }

    suspend fun keep() {
        val id = shown ?: return
        troubleOf { phone.outbox.writeShare(id, box.words.text.toString(), box.to) }?.let(say)
    }

    /** `share`: what stood on the screen under the press. */
    fun send(share: Share, to: ShareTo, name: String) {
        // A second finger, or one meant for the thing before this one.
        if (state.value.share?.id != share.id || state.value.sharedTo != null) return
        val words = box.words.text.toString()
        if (words.encodeToByteArray().size > LONGEST_MESSAGE) return say("This is too long for one message. Shorten it.")
        // Beside the thing itself until that is gone, so that the sheet never stands empty.
        state.update { it.copy(sharedTo = SharedTo(share.id, to, name)) }
        scope.launch {
            var isSent = false
            val trouble = troubleOf { isSent = phone.outbox.sendShare(share.id) { it.letter(words, to, phone.now().toEpochMilli()) } }
            if (!isSent) {
                state.update { if (it.sharedTo?.key == share.id) it.copy(sharedTo = null) else it }
                // A second press finds nothing, and nothing is wrong then.
                if (trouble != null) say("$trouble It wasn’t sent.")
            }
            wake()
        }
    }

    /** On the page "New task". It takes words only. */
    fun toTask(share: Share, then: () -> Unit) {
        scope.launch {
            // Whatever stood there last is written down first, or an old one would seem to be in the way.
            tasks.keep()
            if (!tasks.box.isEmpty) return@launch say("Another task stands on the page “New task”. Make that one first, or clear it.")
            // The board has one line for a title. Longer words are what it is about.
            val own = box.words.text.toString().trim()
            val isTitle = own.length <= LONGEST_TITLE && '\n' !in own
            val form = TaskForm(if (isTitle) own else "", if (isTitle) "" else own, begins = WhenForm(Begins.MYSELF), shared = share.text)
            var isDone = false
            troubleOf { isDone = phone.outbox.shareToForm(share.id) { form } }?.let { return@launch say(it) }
            if (!isDone) return@launch
            tasks.box.put(form)
            then()
        }
    }

    /** Closed without Send. */
    fun drop(share: Share) {
        state.update { if (it.share?.id == share.id) it.copy(share = null) else it }
        say("Not sent.")
        scope.launch { troubleOf { phone.outbox.dropShare(share.id) }?.let(say) }
    }

    fun close() = state.update { it.copy(sharedTo = null) }

    fun forget() {
        shown = null
        box.words.setTextAndPlaceCursorAtEnd("")
        box.to = null
    }
}
