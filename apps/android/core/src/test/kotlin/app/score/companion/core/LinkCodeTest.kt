package app.score.companion.core

import app.score.companion.core.link.Scanned
import app.score.companion.core.link.phoneName
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Address
import kotlin.random.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkCodeTest {
    private val key = Base64Url.of(ByteArray(32) { it.toByte() })
    private val secret = Base64Url.of(ByteArray(32) { (99 - it).toByte() })
    private fun code(
        v: String = "1", key: String = "\"${this.key}\"", secret: String = "\"${this.secret}\"",
        link: String = """["192.168.1.20:40123"]""", home: String = """["192.168.1.20:8797"]""", outside: String = "\"home.example.org:41000\"",
    ) = """{"v":$v,"key":$key,"secret":$secret,"link":$link,"home":$home,"outside":$outside}"""

    @Test
    fun `the example of the contract`() {
        val good = (readLinkCode(code()) as Scanned.Good).code
        assertArrayEquals(ByteArray(32) { it.toByte() }, good.scoreKey)
        assertEquals(listOf(Address("192.168.1.20", 40123)), good.link)
        assertEquals(listOf(Address("192.168.1.20", 8797)), good.home)
        assertEquals(Address("home.example.org", 41000), good.outside)
        assertFalse(good.toString().contains(secret))
        good.forget()
        assertTrue(good.secret.all { it == 0.toByte() })
        assertNull((readLinkCode(code(outside = "null")) as Scanned.Good).code.outside)
        assertTrue(readLinkCode(code().dropLast(1) + ""","more":{"a":[1]}}""") is Scanned.Good)
    }

    @Test
    fun `another version says so, and everything else is no code of Score`() {
        assertEquals(Scanned.Newer, readLinkCode(code(v = "2")))
        val others = listOf(
            "", "https://example.org", "null", "[]", "{}", """{"v":1}""", code(v = "\"1\""), code(v = "0"), code(v = "1.5"),
            code(key = "\"${key.dropLast(1)}\""), code(key = "\"$key=\""), code(key = "1"), code(secret = "null"),
            // The same 32 bytes in another spelling.
            code(key = "\"${key.dropLast(1)}${key.last() + 1}\""),
            code(link = "[]"), code(link = "null"), code(link = "[1]"), code(link = """["8.8.8.8:443"]"""),
            code(link = """["evil.example.org:443"]"""), code(home = """["8.8.8.8:443"]"""), code(home = """["192.168.1.20"]"""),
            code(home = "[]", outside = "null"), code(outside = "\"\""), code(outside = "\"https://x.example.org:1\""), code(outside = "5"),
            code(link = List(9) { "\"10.0.0.$it:1000\"" }.toString()), code() + " ".repeat(2000), "[".repeat(1999),
        )
        for (text in others) assertEquals(text, Scanned.NotScore, readLinkCode(text))
    }

    @Test
    fun `whatever a camera brings, it never throws, and what passes is whole`() = forAll(5_000) { random ->
        val text = when (random.nextInt(3)) {
            0 -> random.text(300)
            1 -> bent(code(), random)
            else -> code(link = "[\"${random.text(20)}\"]", outside = "\"${random.text(20)}\"")
        }
        val scanned = readLinkCode(text)
        if (scanned is Scanned.Good) {
            assertEquals(32, scanned.code.scoreKey.size)
            assertEquals(32, scanned.code.secret.size)
            assertTrue(scanned.code.link.isNotEmpty() && (scanned.code.link + scanned.code.home).all(Address::isHome))
        }
    }

    private fun bent(text: String, random: Random): String {
        val at = random.nextInt(text.length)
        return when (random.nextInt(3)) {
            0 -> text.removeRange(at, at + 1)
            1 -> text.replaceRange(at, at + 1, random.text(2))
            else -> text.substring(0, at)
        }
    }

    @Test
    fun `an address is read in one spelling`() {
        for (good in listOf("10.0.0.1:1", "home.example.org:65535", "a1.b-c.example:80")) assertEquals(good, Address.read(good).toString())
        for (bad in listOf(
            "", ":1", "10.0.0.1", "10.0.0.1:0", "10.0.0.1:65536", "10.0.0.1:080", "010.0.0.1:80", "256.0.0.1:80", "1.2.3:80", "localhost:80",
            "Home.example.org:80", "a_b.example.org:80", "user@example.org:80", "example.org/x:80", "[::1]:80", "a..b:80", "example.org:８０",
        )) assertNull(bad, Address.read(bad))
        val home = listOf("10.1.2.3", "172.16.0.1", "172.31.0.1", "192.168.0.1", "127.0.0.1", "169.254.1.1")
        val away = listOf("172.15.0.1", "172.32.0.1", "192.169.0.1", "11.0.0.1", "100.64.0.1", "home.example.org")
        assertTrue(home.all { Address.read("$it:1")!!.isHome })
        assertTrue(away.none { Address.read("$it:1")!!.isHome })
    }

    @Test
    fun `whatever the phone is called, the name is one that Score takes`() = forAll(2_000) { random ->
        val name = phoneName(random.text(100, "ab \u00a0\n\t\u200b\u202e\u2028\ue000手\ud83d\udcf1"))
        // PhoneNameSchema in packages/contract/src/phone-app.ts.
        assertTrue(name.length in 1..60 && name == name.trim())
        assertFalse(name.last().isHighSurrogate())
        assertNotNull(Regex("[^\\p{C}\\p{Zl}\\p{Zp}]+").matchEntire(name))
    }
}
