package app.score.companion.model

import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.TooLarge
import app.score.companion.core.keep.Vault
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.fitsBeside
import app.score.companion.core.talk.sharedWords
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.UUID
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive

// How a file of the phone comes into the app: copied at once into the vault, sealed, for the right to read it ends.

sealed interface Brought {
    class Here(val file: Enclosed) : Brought
    class Not(val sentence: String) : Brought
}

/** A kind of file that Score takes from nobody. */
class NotTaken : IOException("Not taken")

fun Vault.bring(one: Picked): Brought {
    val id = UUID.randomUUID().toString()
    fun not(why: String) = Brought.Not("“${one.name}” $why")
    return try {
        val content = one.open()
        val stored = content.from.use { put(id, it, LARGEST_FILE) }
        if (stored.size == 0L) {
            delete(id)
            return not("is empty, so it wasn’t added.")
        }
        Brought.Here(Enclosed(id, content.name, null, stored.size, content.isPicture, stored.key))
    } catch (_: TooLarge) {
        not("is larger than 25 MB. Score takes no larger file.")
    } catch (_: NoPicture) {
        not("couldn’t be read as a picture, so it wasn’t added.")
    } catch (_: NotTaken) {
        not("is a kind of file that Score doesn’t take.")
    } catch (_: IOException) {
        not("couldn’t be read, so it wasn’t added.")
    } catch (_: RuntimeException) {
        // Another app's code gives the bytes, and it may do anything.
        not("couldn’t be read, so it wasn’t added.")
    }
}

/** What another app handed over with "Share to Score". */
class Handed(val title: String? = null, val texts: List<String> = emptyList(), val files: List<Picked> = emptyList())

const val NOT_LINKED = "Link this phone with your Score first. Then share it again."
private const val CANT_OPEN = "This phone can’t open what Score keeps on it now. Nothing was taken. Try again in a moment."
private const val MOST_SAID = 3

/** Copies all of it, so that it waits for the person behind the lock. Null: it does. Otherwise why not, without a word of Score's own. */
suspend fun Phone.take(handed: Handed): String? {
    try {
        if (link() == null) return NOT_LINKED
        if (!outbox.open()) return CANT_OPEN
    } catch (_: IOException) {
        return CANT_OPEN
    }
    val words = sharedWords(handed.title.takeIf { handed.files.isEmpty() || handed.texts.isNotEmpty() }, handed.texts)
    // More than fits beside a message goes as a file, whole.
    val asFile = words?.takeUnless(::fitsBeside)?.let { long -> Picked("Shared text.txt") { Content("Shared text.txt", false, long.byteInputStream()) } }
    val all = listOfNotNull(asFile) + handed.files
    val brought = all.take(MOST_FILES).map(vault::bring)
    val files = brought.filterIsInstance<Brought.Here>().map(Brought.Here::file)
    // It took too long, and the person was told so. Then it may not come after all.
    if (!currentCoroutineContext().isActive) files.forEach { vault.delete(it.id) }
    currentCoroutineContext().ensureActive()
    val not = brought.filterIsInstance<Brought.Not>().map(Brought.Not::sentence)
    val said = not.take(MOST_SAID) + listOfNotNull(
        "${not.size - MOST_SAID} more couldn’t be added either.".takeIf { not.size > MOST_SAID },
        "One message takes $MOST_FILES files. The others weren’t added.".takeIf { all.size > MOST_FILES },
    )
    val text = words?.takeIf { asFile == null }.orEmpty()
    if (text.isEmpty() && files.isEmpty()) return said.joinToString(" ").ifEmpty { "There was nothing in it that Score takes." }
    val share = Share(UUID.randomUUID().toString(), now().toEpochMilli(), text, files, said.joinToString(" ").ifEmpty { null })
    val trouble = troubleOf { outbox.keepShare(share) }
    if (trouble != null) return trouble.also { files.forEach { vault.delete(it.id) } }
    // Unlinked meanwhile: then nothing may be left for whoever links it next.
    val isLinked = try { link() != null } catch (_: CantRead) { true }
    if (!isLinked) return NOT_LINKED.also { troubleOf { outbox.dropShare(share.id) } }
    return null
}

/** Null: done. Otherwise why the phone couldn't. */
suspend fun troubleOf(what: suspend () -> Unit): String? = try {
    what()
    null
} catch (_: CantRead) {
    "This phone can’t read what waits to be sent, so nothing can be added to it now. It tries again by itself."
} catch (_: IOException) {
    CANT_STORE
} catch (_: GeneralSecurityException) {
    CANT_STORE
}

private const val CANT_STORE = "This phone couldn’t store that. Is its storage full?"
