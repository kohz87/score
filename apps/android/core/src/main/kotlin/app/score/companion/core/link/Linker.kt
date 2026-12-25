package app.score.companion.core.link

import app.score.companion.core.Base64Url
import app.score.companion.core.SPKI_SIZE
import app.score.companion.core.api.LinkAnswer
import app.score.companion.core.api.LinkRequest
import app.score.companion.core.api.LinkState
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.scoreJson
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Line
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.net.furthest
import app.score.companion.core.net.told
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** The second key, which needs the finger. `sign` shows the system's own question. */
interface ApprovalKey {
    val spki: ByteArray
    suspend fun sign(bytes: ByteArray): Signed
}

sealed interface Signed {
    class Good(val signature: ByteArray) : Signed
    class Not(val failure: Failure) : Signed
}

private const val LINK_PATH = "/app/v1/link"
private const val CONNECT_MS = 2_000
private const val HANDSHAKE_MS = 5_000
/** Its listener is there for ten seconds after the end; one that is silent longer is gone. */
private const val MOST_SILENT = 8
/** A code is good for five minutes, and Score says then that it is over. This is for a Score that doesn't. */
private const val MOST_MS = 6 * 60_000L
/** To tell Score that this phone stops. */
private const val GOODBYE_MS = 4_000L

/**
 * Links this phone: the five steps of docs/APP-API.md. `onNumber` shows the six digits; they stand there until the person has said
 * yes in Score. The secret is gone from memory when this returns, however it returns. Stopped in the middle, it tells Score so, for
 * at most four seconds, and nothing asks any more after that.
 */
class Linker(
    private val identity: PhoneIdentity,
    private val name: String,
    private val approval: ApprovalKey?,
    private val againMs: Long = 1_000,
) {
    /** Null: linked. */
    suspend fun link(code: LinkCode, onNumber: (String) -> Unit): Failure? = try {
        steps(code, onNumber)
    } finally {
        code.forget()
    }

    private suspend fun steps(code: LinkCode, onNumber: (String) -> Unit): Failure? {
        val tls = PinnedTls(code.scoreKey, identity)
        val (address, scoreKey) = when (val reached = reach(tls, code.link)) {
            is Reached.Score -> reached.address to reached.key
            is Reached.Not -> return reached.failure
        }
        val linking = Linking(scoreKey, identity.spki, name, approval?.spki ?: ByteArray(0))
        val second = approval?.let {
            when (val signed = it.sign(linking.approvalKeyBytes())) {
                is Signed.Good -> LinkRequest.Key(Base64Url.of(it.spki), Base64Url.of(signed.signature))
                is Signed.Not -> return signed.failure
            }
        }
        val request = LinkRequest(name, second, Base64Url.of(linking.phoneProof(code.secret)))
        val line = Line(address, tls, Line.Times(CONNECT_MS.toLong(), HANDSHAKE_MS.toLong()))
        try {
            val body = scoreJson.encodeToString(LinkRequest.serializer(), request)
            val nonce = when (val answer = line.ask(Ask("POST", LINK_PATH, body))) {
                is Attempt.Answer -> nonceOf(answer, linking, code.secret) ?: return Failure(Why.STRANGER)
                // It hangs up without a reason when the code is over.
                Attempt.ShutOut -> return Failure(Why.CODE_OVER)
                is Attempt.Silence -> return answer.failure
            }
            onNumber(linking.number(code.secret, nonce))
            val end = withTimeoutOrNull(MOST_MS.milliseconds) { Ended(untilYes(line)) } ?: Ended(Failure(Why.CODE_OVER))
            if (end.failure?.why == Why.LOST || end.failure?.why == Why.CODE_OVER) goodbye(line, tls, code)
            return end.failure
        } catch (e: CancellationException) {
            goodbye(line, tls, code)
            throw e
        } finally {
            line.close()
        }
    }

    private class Ended(val failure: Failure?)

    /**
     * The person can't say yes to a phone that has gone. When their yes was faster, this phone is in Score's list already, and its keys
     * are about to be deleted: so it takes itself off that list.
     */
    private suspend fun goodbye(line: Line, tls: PinnedTls, code: LinkCode) = withContext(NonCancellable) {
        withTimeoutOrNull(GOODBYE_MS.milliseconds) {
            if (stateOf(line.ask(Ask("DELETE", LINK_PATH))) != "linked") return@withTimeoutOrNull
            val door = Door(code.home, null, { Line(it.address, tls, Line.Times(it.connectMs, it.readMs)) }, againMs)
            try {
                ScoreApi(door).unlink()
            } finally {
                withContext(NonCancellable) { door.close() }
            }
        }
    }

    private sealed interface Reached {
        class Score(val address: Address, val key: ByteArray) : Reached
        class Not(val failure: Failure) : Reached
    }

    /** The first address where the pinned key is. */
    private suspend fun reach(tls: PinnedTls, addresses: List<Address>): Reached = withContext(Dispatchers.IO) {
        val failures = mutableListOf<Failure>()
        for (address in addresses) {
            ensureActive()
            when (val key = tls.keyOf(address, CONNECT_MS, HANDSHAKE_MS)) {
                is PinnedTls.KeyOf.Found -> if (key.spki.size == SPKI_SIZE) return@withContext Reached.Score(address, key.spki)
                is PinnedTls.KeyOf.Not -> failures += key.failure
            }
        }
        Reached.Not(furthest(failures))
    }

    /** Null: this side doesn't know the secret, so it isn't the Score whose screen was scanned. */
    private fun nonceOf(answer: Attempt.Answer, linking: Linking, secret: ByteArray): ByteArray? {
        val said = (told(answer) { scoreJson.decodeFromString<LinkAnswer>(it) } as? Told.Good)?.value ?: return null
        val nonce = Base64Url.read(said.nonce, 32) ?: return null
        val proof = Base64Url.read(said.proof, 32) ?: return null
        return nonce.takeIf { linking.isScore(secret, nonce, proof) }
    }

    private fun stateOf(attempt: Attempt): String? =
        (attempt as? Attempt.Answer)?.let { told(it) { text -> scoreJson.decodeFromString<LinkState>(text).state } as? Told.Good }?.value

    private suspend fun untilYes(line: Line): Failure? {
        var silent = 0
        while (true) {
            delay(againMs.milliseconds)
            when (stateOf(line.ask(Ask("GET", LINK_PATH)))) {
                "linked" -> return null
                "refused" -> return Failure(Why.SAID_NO)
                "asks" -> silent = 0
                else -> if (++silent == MOST_SILENT) return Failure(Why.LOST)
            }
        }
    }
}
