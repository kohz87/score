package app.score.companion.core.answer

import app.score.companion.core.api.ModelChoice
import app.score.companion.core.api.lineOf

// The finger's yes about the agents (decision 235). The other side of this file is apps/server/src/phone/proofs.ts.

/** What is signed with the finger: that a stop ends, or another model. `seen`: as it stood on the screen; Score refuses it for what moved on. */
sealed interface AgentsYes {
    /** What the person says yes to, in Android's own question. */
    val title: String
    fun bytes(phoneId: String): ByteArray

    class ResumeAll(val seen: String) : AgentsYes {
        override val title = "Resume all agents"
        override fun bytes(phoneId: String) = canonicalOf("score resume all v1", listOf(phoneId, seen))
    }

    class Resume(val agentId: String, name: String, val seen: String) : AgentsYes {
        override val title = "Resume ${lineOf(name, 60)}"
        override fun bytes(phoneId: String) = canonicalOf("score resume agent v1", listOf(phoneId, agentId, seen))
    }

    /** `connection`: its name, where that of the model alone doesn't say which one it is. */
    class Model(val agentId: String, name: String, label: String, val seen: String, val from: ModelChoice, val to: ModelChoice, connection: String? = null) : AgentsYes {
        override val title = "Give ${lineOf(name, 60)} the model ${lineOf(label, 80)}" + connection?.let { " of ${lineOf(it, 60)}" }.orEmpty()
        override fun bytes(phoneId: String) = canonicalOf("score change model v1", listOf(phoneId, agentId, seen, from.providerId, from.model, to.providerId, to.model))
    }
}
