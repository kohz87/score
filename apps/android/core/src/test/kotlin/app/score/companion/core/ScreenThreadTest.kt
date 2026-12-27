package app.score.companion.core

import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Line
import app.score.companion.core.net.PinnedTls
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.tls.HandshakeCertificates
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Android ends an app that uses the network on the thread of its screen, and the end of a TLS connection is a word to the other side.
 * Java on a computer allows it, so here each connection writes down which thread ended it.
 */
class ScreenThreadTest {
    private val ended = CopyOnWriteArrayList<String>()

    private inner class Told : Socket(Proxy.NO_PROXY) {
        override fun close() {
            if (!isClosed) ended += Thread.currentThread().name
            super.close()
        }
    }

    private inner class Telling : SocketFactory() {
        override fun createSocket(): Socket = Told()
        override fun createSocket(host: String?, port: Int): Socket = Told().apply { connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: InetAddress?, port: Int): Socket = Told().apply { connect(InetSocketAddress(host, port)) }
        override fun createSocket(host: String?, port: Int, from: InetAddress?, fromPort: Int) = createSocket(host, port)
        override fun createSocket(host: InetAddress?, port: Int, from: InetAddress?, fromPort: Int) = createSocket(host, port)
    }

    private fun onScreen(enqueue: MockWebServer.() -> Unit, go: suspend (Line) -> Unit) {
        val score = held("local")
        val screen = Executors.newSingleThreadExecutor { Thread(it, SCREEN) }
        try {
            MockWebServer().use { server ->
                server.useHttps(HandshakeCertificates.Builder().heldCertificate(score).build().sslSocketFactory())
                server.enqueue()
                server.start(InetAddress.getByName("127.0.0.1"), 0)
                val tls = PinnedTls(score.keyHash, softIdentity(), plain = Telling())
                val line = Line(Address("127.0.0.1", server.port), tls, Line.Times(2_000, 5_000))
                runBlocking { withContext(screen.asCoroutineDispatcher()) { go(line) } }
                val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
                while (ended.isEmpty() && System.nanoTime() < until) Thread.sleep(5)
            }
        } finally {
            screen.shutdownNow()
        }
        assertTrue("the connection was ended", ended.isNotEmpty())
        assertEquals("on the thread of the screen", emptyList<String>(), ended.filter { it.startsWith(SCREEN) })
    }

    private fun answer() = MockResponse.Builder().addHeader("content-type", "application/json").body("{}").build()

    @Test
    fun `a line that is closed from the screen says its goodbye elsewhere`() = onScreen({ enqueue(answer()) }) { line ->
        assertTrue(line.ask(Ask("GET", "/x")) is Attempt.Answer)
        line.close()
    }

    @Test
    fun `so does one that went stale and is made anew`() = onScreen({
        enqueue(answer())
        enqueue(MockResponse.Builder().onResponseStart(mockwebserver3.SocketEffect.ShutdownConnection).build())
        enqueue(answer())
    }) { line ->
        assertTrue(line.ask(Ask("GET", "/x")) is Attempt.Answer)
        assertTrue(line.ask(Ask("GET", "/x")) is Attempt.Answer)
        line.close()
    }

    private companion object { const val SCREEN = "screen" }
}
