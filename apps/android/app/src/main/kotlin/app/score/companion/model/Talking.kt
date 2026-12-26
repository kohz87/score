package app.score.companion.model

import app.score.companion.core.api.Question
import app.score.companion.core.net.Told
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What a press in a chat asks of Score, besides writing. For one link. */
class Talking(
    private val reading: Reading, private val live: Live, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope,
    private val say: (String) -> Unit, private val answered: (questionId: String) -> Unit,
) {
    private val seen = mutableMapOf<String, String>()

    fun older(key: ChatKey) {
        scope.launch { live.older(key) }
    }

    /** The newest message stood on the screen. Score is told once, and only when it counts something as unread. */
    fun seen(chatId: String, messageId: String) {
        val unread = state.value.chats?.find { it.id == chatId }?.unread ?: 0
        if (unread == 0 || seen[chatId] == messageId) return
        seen[chatId] = messageId
        scope.launch { if (reading.api.read(chatId, messageId) !is Told.Good) seen.remove(chatId, messageId) else live.touch(null, Part.CHATS) }
    }

    fun stop(chatId: String, messageId: String) {
        scope.launch {
            when (val told = reading.api.stop(chatId, messageId)) {
                is Told.Good -> state.value.talks.keys.filter { it.chatId == chatId }.forEach { live.touch(it, Part.CHATS) }
                is Told.Refused -> say(told.message)
                is Told.Trouble -> say("${sentenceOf(told)} Nothing was stopped.")
            }
        }
    }

    /** An agent that the message names and that isn't in the room yet: it joins, and gets the message. */
    fun add(chatId: String, messageId: String, agentId: String) {
        val one = messageId to agentId
        if (one in state.value.adding) return
        state.update { it.copy(adding = it.adding + one) }
        scope.launch {
            try {
                when (val told = reading.api.add(chatId, messageId, agentId)) {
                    is Told.Good -> Unit
                    is Told.Refused -> say(told.message)
                    is Told.Trouble -> say("${sentenceOf(told)} Press again when Score is there.")
                }
            } finally {
                state.update { it.copy(adding = it.adding - one) }
                state.value.talks.keys.filter { it.chatId == chatId }.forEach { live.touch(it, Part.CHATS) }
            }
        }
    }

    /** Once: Score refuses a second answer, so a lost one may be pressed again. */
    fun answer(question: Question, chosen: List<String>) {
        if (question.id in state.value.answering) return
        state.update { it.copy(answering = it.answering + question.id) }
        scope.launch {
            try {
                when (val told = reading.api.answer(question, chosen)) {
                    is Told.Good -> {
                        // Gone at once; what waits is read again behind it.
                        state.update { it.copy(waiting = it.waiting.filterNot { one -> one.id == question.id }) }
                        answered(question.id)
                        say("Answered.")
                    }
                    is Told.Refused -> say(told.message)
                    is Told.Trouble -> say("${sentenceOf(told)} Press again when Score is there.")
                }
            } finally {
                state.update { it.copy(answering = it.answering - question.id) }
                live.touch(null, Part.WAITING, Part.HOME)
            }
        }
    }

    fun outcome(taskId: String?) {
        state.update { it.copy(outcome = taskId?.let(Outcome::Reading)) }
        if (taskId != null) scope.launch {
            val now = when (val told = reading.api.task(taskId)) {
                is Told.Good -> Outcome.There(taskId, told.value)
                is Told.Trouble -> Outcome.Not(taskId, sentenceOf(told))
            }
            state.update { if (it.outcome?.taskId == taskId) it.copy(outcome = now) else it }
        }
    }
}
