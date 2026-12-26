package app.score.companion.core

import app.score.companion.core.link.LinkCode
import app.score.companion.core.link.Linker
import app.score.companion.core.link.canonical
import app.score.companion.core.net.Address
import app.score.companion.core.net.Why
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.tls.HandshakeCertificates
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

/** The phone's side of the two-sided proof: somebody with Score's own key who doesn't know the secret gets no number on the screen. */
class LinkerTest {
    private val phone = softIdentity()
    private val score = held("local")
    private val secret = ByteArray(32) { (it * 7).toByte() }
    private val nonce = ByteArray(32) { it.toByte() }

    /** Computed here once more, not with the code under test. */
    private fun proof(of: ByteArray, about: ByteArray = nonce): ByteArray = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(of, "HmacSHA256")) }
        .doFinal(canonical("score link score v1", score.certificate.publicKey.encoded, phone.spki, "Phone".toByteArray(), ByteArray(0), about))

    private class Outcome(val end: Why?, val numbers: List<String>, val code: LinkCode, val requests: Int)

    private fun linkWith(nonceSaid: String, proofSaid: String, state: String = "linked"): Outcome = MockWebServer().use { server ->
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(score).build().sslSocketFactory())
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse.Builder().addHeader("content-type", "application/json")
                .body(if (request.method == "POST") """{"nonce":"$nonceSaid","proof":"$proofSaid"}""" else """{"state":"$state"}""").build()
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
        val here = Address("127.0.0.1", server.port)
        val code = LinkCode(score.keyHash, secret.copyOf(), listOf(here), listOf(here), null)
        val numbers = CopyOnWriteArrayList<String>()
        val end = runBlocking { Linker(phone, "Phone", null, againMs = 1).link(code) { numbers += it }?.why }
        Outcome(end, numbers, code, server.requestCount)
    }

    @Test
    fun `Score knows the secret, so the number is shown and the link stands`() {
        val done = linkWith(Base64Url.of(nonce), Base64Url.of(proof(secret)))
        assertEquals(null, done.end)
        assertEquals(1, done.numbers.size)
        assertArrayEquals("the secret is wiped", ByteArray(32), done.code.secret)
        assertEquals(Why.SAID_NO, linkWith(Base64Url.of(nonce), Base64Url.of(proof(secret)), "refused").end)
    }

    @Test
    fun `whoever can't prove the secret links nothing, shows no number, and isn't asked again`() {
        val wrong = listOf(
            Base64Url.of(nonce) to Base64Url.of(proof(ByteArray(32))),
            Base64Url.of(nonce) to Base64Url.of(proof(secret, ByteArray(32))),
            Base64Url.of(nonce) to Base64Url.of(ByteArray(32)),
            Base64Url.of(nonce) to Base64Url.of(proof(secret).copyOf(31)),
            Base64Url.of(nonce) to "",
            "" to Base64Url.of(proof(secret)),
        ) + (0 until 256 step 37).map { bit ->
            Base64Url.of(nonce) to Base64Url.of(proof(secret).also { it[bit / 8] = (it[bit / 8].toInt() xor (1 shl bit % 8)).toByte() })
        }
        for ((nonceSaid, proofSaid) in wrong) {
            val done = linkWith(nonceSaid, proofSaid)
            assertEquals(Why.STRANGER, done.end)
            assertEquals(emptyList<String>(), done.numbers)
            assertEquals(1, done.requests)
            assertArrayEquals(ByteArray(32), done.code.secret)
        }
    }
}
