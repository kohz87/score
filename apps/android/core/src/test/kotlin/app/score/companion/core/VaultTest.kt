package app.score.companion.core

import app.score.companion.core.keep.TooLarge
import app.score.companion.core.keep.Vault
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.util.UUID
import kotlin.random.Random
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val PIECE = 64 * 1024

class VaultTest {
    @get:Rule
    val temporary = TemporaryFolder()
    private val folder by lazy { File(temporary.root, "vault") }
    private val vault by lazy { Vault(folder) }
    private fun id() = UUID.randomUUID().toString()

    private fun size(random: Random) = random.one(listOf(0, 1, random.nextInt(1000), PIECE - 1, PIECE, PIECE + 1, 2 * PIECE, random.nextInt(4 * PIECE)))

    /** A stream may give less than was asked for, as those of other apps do. */
    private fun slow(bytes: ByteArray, random: Random): InputStream = object : FilterInputStream(ByteArrayInputStream(bytes)) {
        override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, if (len == 0) 0 else 1 + random.nextInt(len))
    }

    private fun Vault.all(id: String, key: String): ByteArray = Buffer().also { copy(id, key, it) }.readByteArray()

    @Test
    fun `what went in comes out, of any size, and lies there sealed`() = forAll(100) { random ->
        val bytes = random.nextBytes(size(random))
        val id = id()
        val stored = vault.put(id, slow(bytes, random), Long.MAX_VALUE)
        assertEquals(bytes.size.toLong(), stored.size)
        assertTrue(vault.isWhole(id, stored.key, stored.size))
        assertFalse(vault.isWhole(id, stored.key, stored.size + 1))
        val gone = mutableListOf<Long>()
        val out = Buffer().also { vault.copy(id, stored.key, it, gone::add) }.readByteArray()
        assertArrayEquals(bytes, out)
        assertEquals(gone.sorted(), gone)
        assertEquals(bytes.size.toLong(), gone.last())
        val inside = File(folder, id).readBytes()
        if (bytes.size > 30) assertFalse(inside.toString(Charsets.ISO_8859_1).contains(bytes.copyOf(16).toString(Charsets.ISO_8859_1)))
        vault.delete(id)
    }

    @Test
    fun `changed, cut, with its pieces moved, or with another key it can't be read`() = forAll(200) { random ->
        val id = id()
        val bytes = random.nextBytes(PIECE * 2 + random.nextInt(PIECE))
        val stored = vault.put(id, bytes.inputStream(), Long.MAX_VALUE)
        val file = File(folder, id)
        val sealed = file.readBytes()
        val piece = PIECE + 16
        var key = stored.key
        when (random.nextInt(5)) {
            0 -> file.writeBytes(sealed.also { val at = random.nextInt(it.size); it[at] = (it[at] + 1).toByte() })
            1 -> file.writeBytes(sealed.copyOf(random.nextInt(sealed.size)))
            // Cut exactly between two pieces, the first two changed over.
            2 -> file.writeBytes(sealed.copyOf(piece))
            3 -> file.writeBytes(sealed.copyOfRange(piece, 2 * piece) + sealed.copyOf(piece) + sealed.copyOfRange(2 * piece, sealed.size))
            else -> key = vault.put(id(), bytes.inputStream(), Long.MAX_VALUE).key
        }
        assertThrows(IOException::class.java) { vault.all(id, key) }
        vault.deleteAll()
    }

    @Test
    fun `one that is too large, or breaks off, leaves nothing, and what nobody waits for goes`() {
        assertThrows(TooLarge::class.java) { vault.put(id(), ByteArray(100_001).inputStream(), 100_000) }
        val broken = object : InputStream() {
            var left = PIECE + 5
            override fun read() = if (left-- > 0) 1 else throw IOException("gone")
        }
        assertThrows(IOException::class.java) { vault.put(id(), broken, Long.MAX_VALUE) }
        assertEquals(0, folder.list()!!.size)
        val ids = List(3) { id() }
        ids.forEach { vault.put(it, ByteArray(3).inputStream(), 3) }
        vault.keepOnly(setOf(ids[1]))
        assertEquals(listOf(ids[1]), folder.list()!!.toList())
        vault.deleteAll()
        assertFalse(folder.exists())
        assertThrows(IllegalArgumentException::class.java) { vault.put("../link", ByteArray(1).inputStream(), 1) }
    }
}
