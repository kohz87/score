package app.score.companion.model

import app.score.companion.core.answer.AgentsYes
import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.AgentSettings
import app.score.companion.core.api.AgentsActed
import app.score.companion.core.api.AgentsSettings
import app.score.companion.core.api.lineOf
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Pause, Resume and another model. Each names the agents as they stood on the screen: Score refuses it for what moved on, and the page is read
 * anew. A Pause makes things calmer and goes at once; a Resume ends a stop, and a model can cost more, so both are signed with the finger.
 * Nothing of it is kept for later.
 */
class Settling(
    private val reading: Reading, private val live: Live, private val state: MutableStateFlow<Inside>, private val scope: CoroutineScope,
    private val phone: Phone, private val say: (String) -> Unit,
) {
    fun pauseAll() = once { now -> ended(reading.api.pauseAll(now.everyonePausedAt), UnderYou.ALL, isPause = true) { "All agents are paused." } }

    fun pause(agentId: String) = ofOne(agentId) { agent -> ended(reading.api.pause(agentId, agent.pausedAt), agentId, isPause = true) { "${nameOf(agent)} is paused." } }

    fun resumeAll() = once { now ->
        signed(AgentsYes.ResumeAll(now.everyonePausedAt ?: return@once), UnderYou.ALL) { after ->
            // Paused one by one they stay so, and nobody should wait for them.
            val still = after.items.filter(after::isPaused)
            when (still.size) { 0 -> "All may work again."; 1 -> "Resumed. ${nameOf(still[0])} was paused alone and stays so."; else -> "Resumed. ${still.size} were paused alone and stay so." }
        }
    }

    fun resume(agentId: String) = ofOne(agentId) { agent ->
        signed(AgentsYes.Resume(agentId, agent.name, agent.pausedAt ?: return@ofOne), agentId) { "${nameOf(agent)} may work again." }
    }

    fun model(agentId: String, to: AgentModels.Item) = ofOne(agentId) { agent ->
        val from = agent.model
        if (from == null || from == to.choice) return@ofOne
        // The same name can stand under two connections, and each has its own price and its own reader of the chats.
        val isTwice = state.value.you.models[agentId]?.items.orEmpty().any { it.providerId != to.providerId && (it.model == to.model || it.label == to.label) }
        val connection = to.connection.takeIf { isTwice || to.providerId != from.providerId }
        signed(AgentsYes.Model(agentId, agent.name, to.label, agent.changedAt ?: return@ofOne, from, to.choice, connection), agentId) { "Saved. It counts from the next answer on." }
    }

    private suspend fun signed(yes: AgentsYes, who: String, words: (AgentsSettings) -> String) {
        val device = state.value.device ?: return say("Score wasn’t reached yet. $NOTHING")
        if (!device.approves) return say("$NO_KEY $NOTHING")
        when (val signed = phone.approve(yes.title, yes.bytes(device.id))) {
            is Signed.Not -> say(notSigned(signed.failure, NOTHING))
            is Signed.Good -> {
                // The person has just shown who they are.
                phone.lock.opened()
                ended(reading.api.agents(yes, signed.signature), who, isPause = false, words)
            }
        }
    }

    private fun ended(told: Told<AgentsActed>, who: String, isPause: Boolean, words: (AgentsSettings) -> String) = when (told) {
        is Told.Good -> {
            state.update { it.copy(you = it.you.run { copy(agents = told.value.agents, troubles = troubles - Look.Agents, notHeld = if (isPause && told.value.left.isNotEmpty()) notHeld + who else notHeld - who) }) }
            say(told.value.leftWords(isPause) ?: words(told.value.agents))
        }
        is Told.NotReached -> say(if (told.failure.why == Why.NO_NETWORK) "This phone has no network. $NOTHING" else "Score didn’t answer. Look here again before you press once more.")
        is Told.Trouble -> say(wordsOf(told))
    }

    private fun ofOne(agentId: String, go: suspend (AgentSettings) -> Unit) = once { now -> now.find(agentId)?.let { go(it) } }

    /** Pressed twice it counts once, and one thing after the other. */
    private fun once(go: suspend (AgentsSettings) -> Unit) {
        val seen = state.value.you.agents ?: return
        if (KEY in state.value.answering) return
        state.update { it.copy(answering = it.answering + KEY) }
        scope.launch {
            try { go(seen) } finally {
                state.update { it.copy(answering = it.answering - KEY) }
                live.touchAgents()
            }
        }
    }

    companion object {
        private const val KEY = "settings of the agents"
        private const val NOTHING = "Nothing was changed."
        const val NO_KEY = "This phone can’t ask who holds it, so it can only pause. Resume and choose models in Score on the web."

        /** One of these is on its way. */
        fun isBusy(inside: Inside): Boolean = KEY in inside.answering
        private fun nameOf(agent: AgentSettings) = lineOf(agent.name, 60)
    }
}
