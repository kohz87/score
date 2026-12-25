package app.score.companion.core.keep

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.GeneralSecurityException

/** Closes and opens bytes with a key that never leaves the phone's Keystore. */
interface Sealer {
    fun seal(plain: ByteArray): ByteArray

    /** Throws GeneralSecurityException when it was changed, or the key is gone. */
    fun open(sealed: ByteArray): ByteArray
}

/** One small sealed file. */
class SealedFile(private val file: File, private val sealer: Sealer, private val largest: Long) {
    private val next = File(file.path + ".new")

    /** Null: there is none. What can't be read counts as none too. */
    @Synchronized
    fun read(): ByteArray? = try {
        if (file.length() > largest) null else sealer.open(file.readBytes())
    } catch (_: IOException) {
        null
    } catch (_: GeneralSecurityException) {
        null
    }

    /** All of it or nothing: a phone that dies in the middle keeps the old one. */
    @Synchronized
    fun write(plain: ByteArray) {
        val sealed = sealer.seal(plain)
        if (sealed.size > largest) throw IOException("Too much to keep")
        next.outputStream().use {
            it.write(sealed)
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    @Synchronized
    fun delete() {
        for (one in listOf(file, next)) if (!one.delete() && one.exists()) throw IOException("It couldn’t be deleted")
    }
}
