package app.score.companion.core.keep

import java.io.File

/** The link, in a small sealed file of its own. */
class LinkStore(file: File, sealer: Sealer) {
    private val sealed = SealedFile(file, sealer, 16 * 1024L)

    /** Null: not linked. What can't be read counts as nothing, for without it the phone must be linked again anyway. */
    fun read(): LinkRecord? = sealed.read()?.let(LinkRecord::read)
    fun write(record: LinkRecord) = sealed.write(record.toBytes())
    fun delete() = sealed.delete()
}
