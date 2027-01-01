package app.score.companion.core

import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Place
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.net.told
import app.score.companion.core.net.triesFor
import app.score.companion.core.net.waitSeconds
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Real TLS over 127.0.0.1. What Score itself does is in contract/. */
class DoorTest {
    private val phone = softIdentity()
    private val score = held("local")
    private val open = mutableListOf<AutoCloseable>()

    @After
    fun close() = open.forEach(AutoCloseable::close)

    private fun server(own: HeldCertificate = score) = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(own).build().sslSocketFactory())
        start(InetAddress.getByName("127.0.0.1"), 0)
        open += this
    }

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json; charset=utf-8").body(body).build()

    private fun at(port: Int) = Address("127.0.0.1", port)
    private fun door(home: List<Address>, outside: Address? = null, key: ByteArray = score.keyHash) =
        Door(home, outside, { Line(it.address, PinnedTls(key, phone), Line.Times(it.connectMs, 1_500)) }, againMs = 1)

    /** A port where nobody is. */
    private fun nobody() = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { at(it.localPort) }
    private fun assertNotReached(told: Told<String>, why: Why? = null) = assertTrue("$told", told is Told.NotReached && (why == null || told.failure.why == why))
    private fun Door.get() = runBlocking { ask(Ask("GET", "/app/v1/home")) { it } }

    @Test
    fun `home answers first, and one connection carries what follows`() {
        val (home, outside) = server() to server()
        repeat(3) { home.enqueue(json("{}")) }
        val door = door(listOf(at(home.port)), at(outside.port))
        repeat(3) { assertEquals(Told.Good("{}"), door.get()) }
        assertEquals(Place.HOME, door.place)
        assertEquals(0, outside.requestCount)
        val request = home.takeRequest()
        assertEquals("1", request.headers["x-score-app"])
        assertEquals("identity", request.headers["accept-encoding"])
        assertEquals(0, home.takeRequest().connectionIndex - request.connectionIndex)
    }

    @Test
    fun `each request says who signed the app, when that is known`() {
        val home = server()
        repeat(2) { home.enqueue(json("{}")) }
        val door = door(listOf(at(home.port)))
        val before = AppBuild.signer
        try {
            for (signer in listOf(null, "ab".repeat(32))) {
                AppBuild.signer = signer
                door.get()
                assertEquals(signer, home.takeRequest().headers["x-score-app-key"])
            }
        } finally {
            AppBuild.signer = before
        }
    }

    @Test
    fun `away from home the outside one answers, and back at home the first`() {
        val (outside, home) = server() to server()
        repeat(2) { outside.enqueue(json("1")) }
        val door = door(listOf(nobody()), at(outside.port))
        assertEquals(Told.Good("1"), door.get())
        assertEquals(Place.OUTSIDE, door.place)
        home.enqueue(json("2"))
        val moved = door(listOf(at(home.port)), at(outside.port))
        assertEquals(Told.Good("2"), moved.get())
    }

    @Test
    fun `another computer at the same address hears nothing, not even which path`() {
        val stranger = server(held("local"))
        val real = server().apply { enqueue(json("{}")) }
        assertEquals(Told.Good("{}"), door(listOf(at(stranger.port)), at(real.port)).get())
        assertNotReached(door(listOf(at(stranger.port))).get(), Why.STRANGER)
        assertEquals(0, stranger.requestCount)
    }

    @Test
    fun `a certificate signed by somebody, also by Score's own key for another, isn't Score`() {
        val other = HeldCertificate.Builder().ecdsa256().signedBy(HeldCertificate.Builder().ecdsa256().certificateAuthority(1).build()).build()
        val chain = server(other)
        assertNotReached(door(listOf(at(chain.port))).get())
        assertEquals(0, chain.requestCount)
    }

    @Test
    fun `TLS 1_2 and plain HTTP are nobody`() {
        val old = HangingUp(score, arrayOf("TLSv1.2")) { it.outputStream.write("HTTP/1.1 200 OK\r\n\r\n".toByteArray()) }.also { open += it }
        val plain = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1")).also { open += it }
        val heard = CompletableFuture<ByteArray>()
        thread(isDaemon = true) {
            plain.accept().use {
                heard.complete(it.inputStream.readNBytes(200))
                it.outputStream.write("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n".toByteArray())
            }
        }
        assertNotReached(door(listOf(at(old.port), at(plain.localPort))).get())
        assertEquals(0, old.met.get())
        // The first message of TLS, and no word of HTTP.
        val first = heard.get(5, TimeUnit.SECONDS)
        assertEquals(0x16, first[0].toInt())
        assertFalse(first.toString(Charsets.ISO_8859_1).contains("HTTP"))
    }

    @Test
    fun `hung up on twice means shut out, once doesn't, and nobody there is something else`() {
        val shut = HangingUp(score) {}.also { open += it }
        assertEquals(Told.ShutOut, door(listOf(nobody(), at(shut.port))).get())
        assertEquals(2, shut.met.get())
        assertNotReached(door(listOf(nobody())).get(), Why.NO_ANSWER)
        var times = 0
        val starting = HangingUp(score) {
            if (++times == 2) {
                it.inputStream.read(ByteArray(2000))
                it.outputStream.write("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n{}".toByteArray())
            }
        }.also { open += it }
        assertEquals(Told.Good("{}"), door(listOf(at(starting.port))).get())
    }

    @Test
    fun `a connection that lay still and ended says nothing about the link`() {
        val home = server()
        home.enqueue(json("1").newBuilder().addHeader("connection", "keep-alive").onResponseEnd(mockwebserver3.SocketEffect.ShutdownConnection).build())
        home.enqueue(json("2"))
        val door = door(listOf(at(home.port)))
        assertEquals(Told.Good("1"), door.get())
        assertEquals(Told.Good("2"), door.get())
    }

    @Test
    fun `it follows nobody elsewhere and takes no endless answer`() {
        val (home, other) = server() to server()
        home.enqueue(MockResponse.Builder().code(302).addHeader("location", "https://127.0.0.1:${other.port}/").build())
        assertEquals(Told.NotUnderstood, door(listOf(at(home.port))).get())
        assertEquals(0, other.requestCount)
        repeat(2) { home.enqueue(json("9".repeat(4 * 1024 * 1024 + 1))) }
        assertNotReached(door(listOf(at(home.port))).get())
    }

    private fun stream(body: String) = MockResponse.Builder().addHeader("content-type", "text/event-stream; charset=utf-8").body(body).build()
    private fun Door.hear(heard: MutableList<String>, opened: () -> Unit = {}) = runBlocking { follow(Ask("GET", "/app/v1/stream"), opened, heard::add) }

    @Test
    fun `a stream is heard line by line, begins at home each time, and its end is no trouble`() {
        val (home, outside) = server() to server()
        repeat(2) { outside.enqueue(stream("id: 1\n\nid: 2")) }
        home.enqueue(stream("a\n"))
        val gone = nobody()
        val door = door(listOf(gone), at(outside.port))
        val heard = mutableListOf<String>()
        var opened = 0
        assertEquals(Told.Good(Unit), door.hear(heard) { opened += 1; assertEquals(emptyList<String>(), heard) })
        // The last line had no end, so nobody knows whether it is whole.
        assertEquals(listOf("id: 1", ""), heard)
        assertEquals(1, opened)
        assertEquals(Place.OUTSIDE, door.place)
        val both = door(listOf(at(home.port)), at(outside.port))
        assertEquals(Told.Good(Unit), both.hear(mutableListOf()))
        assertEquals(Place.HOME, both.place)
    }

    @Test
    fun `no stream says why, and silence ends it`() {
        val home = server()
        home.enqueue(json("""{"error":{"code":"not_linked","message":"x"}}""", 401))
        val door = door(listOf(at(home.port)))
        assertEquals(Told.Removed, door.hear(mutableListOf()) { throw AssertionError("It wasn't opened") })
        home.enqueue(json("{}"))
        assertEquals(Told.NotUnderstood, door.hear(mutableListOf()))
        assertNotReached(door(listOf(nobody())).let { empty -> runBlocking { empty.follow(Ask("GET", "/"), {}, {}) } }.let { if (it is Told.NotReached) it else Told.Good("$it") })
        // Longer than the reading may wait for a word.
        home.enqueue(stream("a\n").newBuilder().body("a\nb\n").throttleBody(2, 4, TimeUnit.SECONDS).build())
        val heard = mutableListOf<String>()
        val from = System.nanoTime()
        assertEquals(Told.Good(Unit), door.hear(heard))
        assertEquals(listOf("a"), heard)
        assertTrue((System.nanoTime() - from) / 1_000_000 in 1_400..3_500)
    }

    @Test
    fun `a file comes as its bytes, and an error in its place as an error`() {
        val home = server()
        val bytes = ByteArray(300_000) { it.toByte() }
        home.enqueue(MockResponse.Builder().addHeader("content-type", "application/octet-stream").body(okio.Buffer().write(bytes)).build())
        home.enqueue(json("""{"error":{"code":"not_found","message":"Gone."}}""", 404))
        val door = door(listOf(at(home.port)))
        val ask = { Ask("GET", "/app/v1/x", wantsFile = true) }
        org.junit.Assert.assertArrayEquals(bytes, (runBlocking { door.fetch(ask()) } as Told.Good).value)
        assertEquals(Told.Refused("not_found", "Gone."), runBlocking { door.fetch(ask()) })
    }

    @Test
    fun `it knows whether a word of it left the phone`() {
        val stranger = server(held("local"))
        val shut = HangingUp(score) {}.also { open += it }
        fun left(address: Address) = Ask("POST", "/app/v1/x", "{}").also { ask -> runBlocking { door(listOf(address)).ask(ask) { it } } }.mayHaveArrived
        assertFalse(left(nobody()))
        assertFalse(left(at(stranger.port)))
        // Score hung up, and whether it read anything nobody can say.
        assertTrue(left(at(shut.port)))
    }

    @Test
    fun `NEW A7-14, what one page asks ends when Score takes too long, and isn't begun anew at another address`() {
        val (home, outside) = server() to server()
        home.enqueue(json("{}"))
        val slow = { MockResponse.Builder().headersDelay(5, TimeUnit.SECONDS).code(200).build() }
        home.enqueue(slow())
        home.enqueue(json("{}"))
        val door = door(listOf(at(home.port)), at(outside.port))
        val page = { runBlocking { door.ask(Ask("GET", "/app/v1/reports", isOfOnePage = true)) { it } } }
        assertEquals(Told.Good("{}"), door.get())
        assertNotReached(page(), Why.NO_ANSWER)
        assertEquals(2 to 0, home.requestCount to outside.requestCount)
        // Score is still there.
        assertEquals(Told.Good("{}"), door.get())
        // Where nobody is at home, the other address is tried as ever.
        outside.enqueue(json("{}"))
        val away = door(listOf(nobody()), at(outside.port))
        assertEquals(Told.Good("{}"), runBlocking { away.ask(Ask("GET", "/app/v1/reports", isOfOnePage = true)) { it } })
    }

    @Test
    fun `each error by the contract's table`() {
        fun error(status: Int, code: String, message: String = "A sentence.") =
            told(Attempt.Answer(status, true, """{"error":{"code":"$code","message":"$message"}}""")) { it }
        assertEquals(Told.Removed, error(401, "not_linked"))
        assertEquals(Told.TooOld("A sentence."), error(426, "app_too_old"))
        assertEquals(Told.Refused("internal", "A sentence."), error(500, "internal"))
        assertEquals(Told.Refused("new_one", "Score couldn’t do that."), error(499, "new_one", ""))
        assertEquals(Told.Refused("busy", "a b"), error(429, "busy", "a\\u202e\\nb"))
        assertEquals(Told.NotUnderstood, told(Attempt.Answer(500, false, "<html>")) { it })
        assertEquals(Told.NotUnderstood, told(Attempt.Answer(200, false, "<html>")) { it })
        assertEquals(Told.NotUnderstood, told(Attempt.Answer(200, true, "")) { throw IllegalArgumentException() })
    }

    @Test
    fun `whatever addresses there are, every one is tried once, home before outside, within the time for home`() = forAll { random ->
        val home = List(random.nextInt(6)) { Address("10.0.0.$it", 1000 + it) }
        val outside = if (random.nextBoolean()) Address("home.example.org", 1) else null
        val last = if (home.isEmpty() || random.nextBoolean()) null else random.one(home)
        val tries = triesFor(home, outside, last)
        assertEquals((home + listOfNotNull(outside)).toSet(), tries.map { it.address }.toSet())
        assertEquals(home.size + if (outside == null) 0 else 1, tries.size)
        assertEquals(tries.sortedBy { it.place }, tries)
        if (last != null) assertEquals(last, tries.first().address)
        assertTrue(tries.filter { it.place == Place.HOME }.sumOf { it.connectMs } <= 3_000)
        if (outside == null) assertNull(tries.find { it.place == Place.OUTSIDE })
    }

    @Test
    fun `it waits 1, 2, 4 and at most 60 seconds`() {
        assertEquals(listOf(0, 1, 2, 4, 8, 16, 32, 60, 60), (0..8).map(::waitSeconds))
        assertEquals(60, waitSeconds(Int.MAX_VALUE))
    }
}
