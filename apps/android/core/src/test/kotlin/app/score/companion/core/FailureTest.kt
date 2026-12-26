package app.score.companion.core

import app.score.companion.core.link.LinkCode
import app.score.companion.core.link.Linker
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.KeyCantSign
import app.score.companion.core.net.Line
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Why
import app.score.companion.core.net.furthest
import app.score.companion.core.net.traceOf
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.ServerSocket
import java.net.SocketAddress
import java.net.SocketTimeoutException
import java.net.URI
import java.security.InvalidKeyException
import java.security.PrivateKey
import java.security.ProviderException
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLHandshakeException
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import okhttp3.EventListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Each way of failing is told apart, and what is told of it holds nothing private. */
class FailureTest {
    private val phone = softIdentity()
    private val score = held("local")
    private val open = mutableListOf<AutoCloseable>()

    @After
    fun close() = open.forEach(AutoCloseable::close)

    /** As a handle of a Keystore whose chip said yes and then can't sign. */
    private object Useless : PrivateKey {
        private fun readResolve(): Any = Useless
        override fun getAlgorithm() = "EC"
        override fun getFormat() = null
        override fun getEncoded() = null
    }
    private val cantSign = PhoneIdentity(phone.certificate, Useless)

    private fun nobody() = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
    /** Takes every connection and says something that isn't TLS. */
    private fun other(): Int {
        val socket = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).also { open += it }
        thread(isDaemon = true) {
            while (!socket.isClosed) runCatching { socket.accept().use { it.outputStream.write("220 hello\r\n".toByteArray()); it.inputStream.read(ByteArray(500)) } }
        }
        return socket.localPort
    }

    private fun score(wantsKey: Boolean = false) = HangingUp(score, wantsKey = wantsKey) { it.inputStream.read(ByteArray(2000)) }.also { open += it }.port
    private fun link(port: Int, who: PhoneIdentity = phone, key: ByteArray = score.keyHash) = runBlocking {
        val here = Address("127.0.0.1", port)
        Linker(who, "Phone", null, againMs = 1).link(LinkCode(key, ByteArray(32), listOf(here), listOf(here), null)) { throw AssertionError("A number") }
    }

    private fun ask(port: Int, who: PhoneIdentity = phone, isOnline: Boolean = true): Attempt = runBlocking {
        Line(Address("127.0.0.1", port), PinnedTls(score.keyHash, who) { isOnline }, Line.Times(1_000, 1_000)).ask(Ask("GET", "/x"))
    }
    private fun Attempt.why() = (this as Attempt.Silence).failure.why

    @Test
    fun `linking tells nobody there, no TLS, another key, a key that can't sign and an old code apart`() {
        assertEquals(Why.NO_ANSWER, link(nobody())?.why)
        assertEquals(Why.NOT_SECURED, link(other())?.why)
        assertEquals(Why.STRANGER, link(score(), key = ByteArray(32))?.why)
        assertEquals(Why.CANT_SIGN, link(score(wantsKey = true), cantSign)?.why)
        assertEquals(Why.CODE_OVER, link(score())?.why)
    }

    @Test
    fun `so does connecting, and without a network it says that`() {
        assertEquals(Why.NO_ANSWER, ask(nobody()).why())
        assertEquals(Why.NO_NETWORK, ask(nobody(), isOnline = false).why())
        // Somebody took the connection, so there is a network, whatever the phone thinks.
        assertEquals(Why.NOT_SECURED, ask(other(), isOnline = false).why())
        assertEquals(Why.CANT_SIGN, ask(score(wantsKey = true), cantSign).why())
        assertEquals(Attempt.ShutOut, ask(score()))
    }

    @Test
    fun `a key is tried as TLS uses it`() {
        assertTrue(phone.canSign())
        assertFalse(cantSign.canSign())
    }

    @Test
    fun `the code holds kinds of errors and none of their words`() = forAll { random ->
        val secret = "192.168.1.20:8797 ${Base64Url.of(random.nextBytes(32))}"
        fun one(cause: Throwable?): Throwable = random.one(
            listOf(
                { ConnectException("Failed to connect to /$secret") }, { SocketTimeoutException(secret) }, { SSLHandshakeException(secret) },
                { InvalidKeyException(secret) }, { ProviderException(secret) }, { KeyCantSign() }, { IOException(secret) }, { IllegalStateException(secret) },
            ),
        )().also { if (cause != null && it.cause == null) it.initCause(cause) }
        val e = (0..random.nextInt(12)).fold(null as Throwable?) { cause, _ -> one(cause) }!!
        val code = Failure(random.one(Why.entries), traceOf(e)).code
        assertTrue(code, Regex("[NL][1-8]-[A-Z]{1,8}").matches(code))
        assertEquals("CH", traceOf(ConnectException().apply { initCause(SSLHandshakeException("")) }))
    }

    @Test
    fun `every reason has a code of its own, and of several addresses the one that got furthest is told`() {
        assertEquals(Why.entries.size, Why.entries.map { it.code }.toSet().size)
        val all = listOf(Why.NO_ANSWER, Why.NOT_SECURED, Why.STRANGER).map { Failure(it) }
        assertEquals(Why.NOT_SECURED, furthest(all).why)
        assertEquals(Why.NO_ANSWER, furthest(emptyList()).why)
    }

    /** What the phone has set for its browser, or a company for its phones, must not see where Score is. */
    @Test
    fun `no proxy of the phone is ever used, and OkHttp repeats nothing by itself`() {
        val proxy = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).also { open += it }
        val met = AtomicInteger()
        thread(isDaemon = true) { while (!proxy.isClosed) runCatching { proxy.accept().close(); met.incrementAndGet() } }
        val before = ProxySelector.getDefault()
        try {
            for (type in listOf(Proxy.Type.SOCKS, Proxy.Type.HTTP)) {
                ProxySelector.setDefault(object : ProxySelector() {
                    override fun select(uri: URI?) = listOf(Proxy(type, InetSocketAddress("127.0.0.1", proxy.localPort)))
                    override fun connectFailed(uri: URI?, address: SocketAddress?, e: IOException?) = Unit
                })
                assertEquals(Attempt.ShutOut, ask(score()))
                assertTrue(PinnedTls(score.keyHash, phone).keyOf(Address("127.0.0.1", score()), 1_000, 1_000) is PinnedTls.KeyOf.Found)
            }
        } finally {
            ProxySelector.setDefault(before)
        }
        assertEquals(0, met.get())
        val client = PinnedTls(score.keyHash, phone).client(1, 1, EventListener.Factory { EventListener.NONE })
        assertFalse(client.retryOnConnectionFailure)
        assertEquals(Proxy.NO_PROXY, client.proxy)
    }
}
