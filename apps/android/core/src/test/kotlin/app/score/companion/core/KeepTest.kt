package app.score.companion.core

import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.LinkStore
import app.score.companion.core.keep.Sealer
import app.score.companion.core.net.Address
import java.io.File
import java.security.GeneralSecurityException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.random.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The Keystore's way of sealing with a key in software. */
class SoftSealer(random: Random) : Sealer {
    private val key = SecretKeySpec(random.nextBytes(32), "AES")
    override fun seal(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray {
        if (sealed.size < 28) throw GeneralSecurityException("short")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, 12)) }
        return cipher.doFinal(sealed, 12, sealed.size - 12)
    }
}

class KeepTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun record(random: Random) = LinkRecord(
        Base64Url.of(random.nextBytes(32)),
        List(1 + random.nextInt(4)) { Address("192.168.${random.nextInt(256)}.${random.nextInt(256)}", 1 + random.nextInt(65535)) },
        if (random.nextBoolean()) Address("home.example.org", 41000) else null,
        random.nextBoolean(),
        random.one(LinkRecord.LOCK_CHOICES),
    )

    @Test
    fun `what was written is read back, sealed on the disk, and gone when unlinked`() = forAll(200) { random ->
        val file = File(folder.root, "link")
        val store = LinkStore(file, SoftSealer(random))
        assertNull(store.read())
        val records = List(3) { record(random) }
        for (one in records) {
            store.write(one)
            assertEquals(one, store.read())
        }
        val text = file.readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(text.contains("192.168") || text.contains("scoreKey"))
        store.delete()
        assertNull(store.read())
        assertEquals(emptyList<String>(), folder.root.list()!!.toList())
        store.delete()
    }

    @Test
    fun `a file that was changed, cut, or sealed with another key is not none, and nothing is written over it`() = forAll { random ->
        val file = File(folder.root, "link")
        val store = LinkStore(file, SoftSealer(random))
        store.write(record(random))
        val bytes = file.readBytes()
        when (random.nextInt(4)) {
            0 -> file.writeBytes(bytes.also { val at = random.nextInt(it.size); it[at] = (it[at] + 1).toByte() })
            1 -> file.writeBytes(bytes.copyOf(random.nextInt(bytes.size)))
            2 -> file.writeBytes(random.nextBytes(random.nextInt(200)))
            else -> file.writeBytes(SoftSealer(random).seal(record(random).toBytes()))
        }
        val lies = file.readBytes()
        val after = LinkStore(file, SoftSealer(random))
        for (one in listOf(store, after)) assertThrows(CantRead::class.java) { one.read() }
        assertThrows(CantRead::class.java) { after.write(record(random)) }
        assertArrayEquals(lies, file.readBytes())
        // Only when the person says so.
        after.delete()
        assertNull(after.read())
    }

    @Test
    fun `no bytes make a record that isn't whole`() = forAll(2_000) { random ->
        val good = record(random).toBytes()
        good[random.nextInt(good.size)] = random.nextInt(256).toByte()
        LinkRecord.read(good)?.let { assertTrue(it.home.isNotEmpty() || it.outside != null) }
        assertNull(LinkRecord.read(random.text(100).encodeToByteArray()))
    }

    @Test
    fun `locked at the start, and again after the time away and never before`() = forAll(1_000) { random ->
        var now = random.nextLong(1_000_000)
        val lock = AppLock { now }
        assertTrue(lock.isLocked)
        repeat(20) {
            if (lock.isLocked) lock.opened()
            val after = random.one(LinkRecord.LOCK_CHOICES)
            lock.left()
            val away = random.nextLong(40 * 60_000)
            now += away
            // A second "left" without coming back doesn't begin the time anew.
            lock.left()
            lock.cameBack(after)
            assertEquals(away >= after * 60_000L, lock.isLocked)
            // Coming back twice doesn't open it, nor lock it.
            val before = lock.isLocked
            lock.cameBack(after)
            assertEquals(before, lock.isLocked)
        }
    }
}
