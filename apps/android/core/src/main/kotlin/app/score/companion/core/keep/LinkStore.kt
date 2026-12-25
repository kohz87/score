package app.score.companion.core.keep

import java.io.File

/** The link, in a small sealed file of its own. */
class LinkStore(file: File, sealer: Sealer) {
    private val sealed = SealedFile(file, sealer, 16 * 1024L)

    /** Null: not linked. Throws CantRead when there is a link, or may be, and it can't be read. */
    fun read(): LinkRecord? = sealed.read()?.let { LinkRecord.read(it) ?: throw CantRead() }
    fun write(record: LinkRecord) = sealed.write(record.toBytes())
    fun delete() = sealed.delete()
}
