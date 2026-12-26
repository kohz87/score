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
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import okhttp3.tls.HandshakeCertificates
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Cancel, or the app being left, while the number is shown. */
class StopLinkingTest {
    private val phone = softIdentity()
    private val score = held("local")
    private val secret = ByteArray(32) { (it * 7).toByte() }
    private val nonce = ByteArray(32) { it.toByte() }
    private val asked = CopyOnWriteArrayList<String>()
    private val server = MockWebServer()
    private var afterStop: MockResponse = json("""{"state":"refused"}""")
    private var state: MockResponse = json("""{"state":"asks"}""")

    private fun json(body: String) = MockResponse.Builder().addHeader("content-type", "application/json").body(body).build()
    private fun proof() = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(secret, "HmacSHA256")) }
        .doFinal(canonical("score link score v1", score.certificate.publicKey.encoded, phone.spki, "Phone".toByteArray(), ByteArray(0), nonce))

    private fun code(): LinkCode {
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(score).build().sslSocketFactory())
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                asked += "${request.method} ${request.url.encodedPath}"
                return when (request.method) {
                    "POST" -> json("""{"nonce":"${Base64Url.of(nonce)}","proof":"${Base64Url.of(proof())}"}""")
                    "DELETE" -> if (request.url.encodedPath.endsWith("/link")) afterStop else MockResponse.Builder().code(204).build()
                    else -> state
                }
            }
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
        val here = Address("127.0.0.1", server.port)
        return LinkCode(score.keyHash, secret.copyOf(), listOf(here), listOf(here), null)
    }

    @After
    fun close() = server.close()

    private fun stopAtTheNumber(code: LinkCode): Long = runBlocking {
        val shown = CompletableDeferred<Unit>()
        val linking = launch { Linker(phone, "Phone", null, againMs = 20).link(code) { shown.complete(Unit) } }
        shown.await()
        delay(100)
        val from = System.nanoTime()
        linking.cancelAndJoin()
        (System.nanoTime() - from) / 1_000_000
    }

    @Test
    fun `it tells Score, asks nothing more, and the secret is gone`() {
        val code = code()
        stopAtTheNumber(code)
        assertEquals("DELETE /app/v1/link", asked.last())
        val before = asked.size
        Thread.sleep(200)
        assertEquals(before, asked.size)
        assertArrayEquals(ByteArray(32), code.secret)
    }

    @Test
    fun `when the yes was faster it unlinks itself`() {
        afterStop = json("""{"state":"linked"}""")
        stopAtTheNumber(code())
        assertEquals(listOf("DELETE /app/v1/link", "DELETE /app/v1/device"), asked.takeLast(2))
    }

    @Test
    fun `a Score that says nothing holds it up for a few seconds only`() {
        afterStop = MockResponse.Builder().onResponseStart(SocketEffect.Stall).build()
        val ms = stopAtTheNumber(code())
        assertTrue("$ms", ms in 3_000..5_500)
    }

    @Test
    fun `a Score that stops answering ends it by itself, with its own reason`() {
        state = MockResponse.Builder().code(500).build()
        val code = code()
        assertEquals(Why.LOST, runBlocking { Linker(phone, "Phone", null, againMs = 1).link(code) { } }?.why)
        assertEquals("DELETE /app/v1/link", asked.last())
    }
}
