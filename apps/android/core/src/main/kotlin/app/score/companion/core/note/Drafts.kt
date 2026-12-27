package app.score.companion.core.note

import app.score.companion.core.keep.CantRead
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import java.io.IOException
import java.security.GeneralSecurityException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/** One memory that is to be forgotten for good; asked again with the same key it counts once. `many`: how often the same words stood there, each of them pressed. */
@Serializable
data class Forget(val agentId: String, val path: String, val line: String, val key: String, val many: Int = 1)

/** What was written on notes and isn't in Score yet, sealed on the phone, with the pictures that were put in. Nothing leaves it but by Score's yes or the person's. */
class Drafts(private val file: SealedFile, val vault: Vault, private val io: CoroutineDispatcher) {
    @Serializable
    private data class Kept(val drafts: List<NoteDraft> = emptyList(), val forgets: List<Forget> = emptyList())

    private val _all = MutableStateFlow<List<NoteDraft>>(emptyList())
    /** Memories that the person has forgotten here and Score hasn't yet. */
    var forgets: List<Forget> = emptyList()
        private set
    private val _cantRead = MutableStateFlow(false)
    val all: StateFlow<List<NoteDraft>> = _all.asStateFlow()

    /** Something lies there, and this phone can't read it now. Nothing of it was touched. */
    val cantRead: StateFlow<Boolean> = _cantRead.asStateFlow()

    private var isOpen = false
    private val writing = Mutex()
    /** What lies on the disk. */
    private var written = Kept()

    /** False: it can't be read now; ask again later. */
    suspend fun open(): Boolean = writing.withLock {
        if (isOpen) return true
        val found = withContext(io) {
            try {
                file.read()?.let { json.decodeFromString(Kept.serializer(), it.decodeToString()) } ?: Kept()
            } catch (_: CantRead) {
                null
            } catch (_: SerializationException) {
                null
            }
        }
        _cantRead.value = found == null
        if (found == null) return false
        written = found
        // What was written before it could be read counts, too.
        _all.update { now -> found.drafts.filter { old -> now.none { it.id == old.id } } + now }
        forgets = found.forgets.filter { it !in forgets } + forgets
        val files = _all.value.flatMapTo(HashSet()) { it.files }
        withContext(io) { vault.keepOnly(files) }
        isOpen = true
        true
    }

    /** False: the phone can't store it now. It stays in memory, and the next one takes it along. */
    suspend fun put(draft: NoteDraft): Boolean {
        _all.update { all -> if (all.any { it.id == draft.id }) all.map { if (it.id == draft.id) draft else it } else all + draft }
        return write()
    }

    suspend fun drop(id: String): Boolean {
        if (_all.value.none { it.id == id }) return true
        _all.update { all -> all.filter { it.id != id } }
        return write()
    }

    suspend fun put(forget: Forget): Boolean { forgets = forgets.filter { it.key != forget.key } + forget; return write() }
    suspend fun drop(forget: Forget): Boolean { forgets = forgets.filter { it.key != forget.key }; return write() }

    /** Of several that wait here only one writes, and it writes what is the last by then. */
    private suspend fun write(): Boolean = writing.withLock {
        withContext(NonCancellable) {
            val now = Kept(_all.value, forgets)
            if (now.drafts === written.drafts && now.forgets == written.forgets) return@withContext true
            if (!isOpen) return@withContext false
            try {
                withContext(io) { if (now == Kept()) file.delete() else file.write(json.encodeToString(Kept.serializer(), now).encodeToByteArray()) }
                written = now
                true
            } catch (_: IOException) {
                false
            } catch (_: GeneralSecurityException) {
                false
            }
        }
    }

    /** The person said so, or Score did. */
    suspend fun forget() = writing.withLock {
        _all.value = emptyList()
        forgets = emptyList()
        written = Kept()
        _cantRead.value = false
        withContext(NonCancellable + io) {
            // One that fails doesn't keep the other; without its key it is worth nothing.
            try { file.delete() } catch (_: IOException) { }
            try { vault.deleteAll() } catch (_: IOException) { }
        }
        isOpen = true
    }

    private companion object { val json = Json { ignoreUnknownKeys = true } }
}
