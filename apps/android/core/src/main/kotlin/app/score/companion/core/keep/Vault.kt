package app.score.companion.core.keep

import app.score.companion.core.Base64Url
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import okio.BufferedSink
import okio.blackholeSink
import okio.buffer

/** More than Score takes. */
class TooLarge : IOException("Too large")

/**
 * Photos and files that wait to be sent, each sealed with a key of its own that stands in the sealed list of what waits. In pieces, so that a
 * large one is never in memory whole; each piece knows its place and whether it is the last, so none can be moved or cut off.
 */
class Vault(private val folder: File) {
    class Stored(val key: String, val size: Long)

    /** Reads to the end, or throws TooLarge and keeps nothing. */
    fun put(id: String, from: InputStream, largest: Long): Stored {
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("No folder")
        val key = ByteArray(KEY).also(SecureRandom()::nextBytes)
        var size = 0L
        var isWhole = false
        try {
            fileOf(id).outputStream().use { out ->
                val (piece, following) = ByteArray(PIECE) to ByteArray(PIECE)
                var length = fill(from, piece)
                var n = 0
                while (true) {
                    val more = if (length < PIECE) 0 else fill(from, following)
                    size += length
                    if (size > largest) throw TooLarge()
                    out.write(cipher(Cipher.ENCRYPT_MODE, key, n++, more == 0).doFinal(piece, 0, length))
                    if (more == 0) break
                    following.copyInto(piece)
                    length = more
                }
                out.fd.sync()
            }
            isWhole = true
        } catch (e: GeneralSecurityException) {
            throw IOException(e)
        } finally {
            if (!isWhole) delete(id)
        }
        return Stored(Base64Url.of(key), size)
    }

    /** Throws IOException when it isn't whole and unchanged. `each`: how many bytes have gone. */
    fun copy(id: String, key: String, to: BufferedSink, each: (Long) -> Unit = {}) {
        val secret = Base64Url.read(key, KEY) ?: throw IOException("No key")
        try {
            fileOf(id).inputStream().use { from ->
                val (piece, following) = ByteArray(PIECE + TAG) to ByteArray(PIECE + TAG)
                var length = fill(from, piece)
                var n = 0
                var gone = 0L
                while (true) {
                    val more = if (length < piece.size) 0 else fill(from, following)
                    val plain = cipher(Cipher.DECRYPT_MODE, secret, n++, more == 0).doFinal(piece, 0, length)
                    to.write(plain)
                    gone += plain.size
                    each(gone)
                    if (more == 0) break
                    following.copyInto(piece)
                    length = more
                }
            }
        } catch (e: GeneralSecurityException) {
            throw IOException(e)
        }
    }

    /** Opened from the first piece to the last. */
    fun isWhole(id: String, key: String, size: Long): Boolean = try {
        var all = 0L
        copy(id, key, blackholeSink().buffer()) { all = it }
        all == size
    } catch (_: IOException) {
        false
    }

    fun delete(id: String) {
        fileOf(id).delete()
    }

    /** What nobody waits for any more goes: the rest of an app that ended in the middle. */
    fun keepOnly(ids: Set<String>) {
        folder.listFiles().orEmpty().forEach { if (it.name !in ids) it.delete() }
    }

    fun deleteAll() {
        if (!folder.deleteRecursively()) throw IOException("They couldn’t be deleted")
    }

    private fun fileOf(id: String) = File(folder, id.also { require(ID.matches(it)) { "file id" } })

    /** As much as there is, up to the whole piece. Java's own `readNBytes` came to Android with 13. */
    private fun fill(from: InputStream, piece: ByteArray): Int {
        var length = 0
        while (length < piece.size) {
            val n = from.read(piece, length, piece.size - length)
            if (n < 0) break
            length += n
        }
        return length
    }

    /** The key is used for one file and written once, so the place of the piece is nonce enough. */
    private fun cipher(mode: Int, key: ByteArray, n: Int, isLast: Boolean): Cipher {
        val nonce = ByteBuffer.allocate(12).putInt(n).putInt(if (isLast) 1 else 0).array()
        return Cipher.getInstance("AES/GCM/NoPadding").apply { init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG * 8, nonce)) }
    }

    private companion object {
        const val KEY = 32
        const val TAG = 16
        const val PIECE = 64 * 1024
        val ID = Regex("[0-9a-f-]{36}")
    }
}
