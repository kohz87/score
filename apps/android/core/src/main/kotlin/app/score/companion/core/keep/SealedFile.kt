package app.score.companion.core.keep

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.StandardCopyOption
import java.security.GeneralSecurityException

/** Closes and opens bytes with a key that never leaves the phone's Keystore. */
interface Sealer {
    fun seal(plain: ByteArray): ByteArray

    /** Throws GeneralSecurityException when it was changed, or the key is gone. */
    fun open(sealed: ByteArray): ByteArray
}

/**
 * Something lies there and can't be read now: the Keystore or the disk failed, perhaps for a moment only, or it was changed. It must
 * never be taken for "there is none", or what lies there would be deleted or written over.
 */
class CantRead(cause: Throwable? = null) : IOException("It can’t be read", cause)

/** One small sealed file. */
class SealedFile(private val file: File, private val sealer: Sealer, private val largest: Long) {
    private val next = File(file.path + ".new")

    /** What lies there was read once, or there is nothing. Until then nothing is written over it. */
    private var isKnown = false

    /** Null: there is none. Throws CantRead when there is one, or may be. */
    @Synchronized
    fun read(): ByteArray? {
        val plain = try {
            if (Files.size(file.toPath()) > largest) throw CantRead()
            sealer.open(Files.readAllBytes(file.toPath()))
        } catch (_: NoSuchFileException) {
            null
        } catch (e: IOException) {
            throw CantRead(e)
        } catch (e: GeneralSecurityException) {
            throw CantRead(e)
        }
        isKnown = true
        return plain
    }

    /** All of it or nothing: a phone that dies in the middle keeps the old one. */
    @Synchronized
    fun write(plain: ByteArray) {
        if (!isKnown) read()
        val sealed = sealer.seal(plain)
        if (sealed.size > largest) throw IOException("Too much to keep")
        next.outputStream().use {
            it.write(sealed)
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    /** Only when the person said so, or Score did. */
    @Synchronized
    fun delete() {
        for (one in listOf(file, next)) if (!one.delete() && one.exists()) throw IOException("It couldn’t be deleted")
        isKnown = true
    }
}
