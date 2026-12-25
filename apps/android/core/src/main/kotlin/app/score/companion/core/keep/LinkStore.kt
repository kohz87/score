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
class LinkStore(private val file: File, private val sealer: Sealer) {
    private val next = File(file.path + ".new")

    /** Null: not linked. What can't be read counts as nothing, for without it the phone must be linked again anyway. */
    @Synchronized
    fun read(): LinkRecord? = try {
        if (file.length() > LARGEST) null else LinkRecord.read(sealer.open(file.readBytes()))
    } catch (_: IOException) {
        null
    } catch (_: GeneralSecurityException) {
        null
    }

    /** All of it or nothing: a phone that dies in the middle keeps the old one. */
    @Synchronized
    fun write(record: LinkRecord) {
        next.outputStream().use {
            it.write(sealer.seal(record.toBytes()))
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    @Synchronized
    fun delete() {
        for (one in listOf(file, next)) if (!one.delete() && one.exists()) throw IOException("The link couldn’t be deleted")
    }

    private companion object {
        const val LARGEST = 16 * 1024L
    }
}
