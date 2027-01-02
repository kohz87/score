package app.score.companion

import android.app.Activity
import android.app.Application
import android.net.ConnectivityManager
import android.os.Build
import android.os.SystemClock
import app.score.companion.core.AppBuild
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.LinkStore
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Failure
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.Why
import app.score.companion.core.net.traceOf
import app.score.companion.core.keep.Way
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Outbox
import app.score.companion.core.told.Ledger
import app.score.companion.core.told.LedgerStore
import app.score.companion.drawn.wipeDrawn
import app.score.companion.keys.Finger
import app.score.companion.keys.KeystoreSealer
import app.score.companion.keys.PhoneKeys
import app.score.companion.keys.looksAt
import app.score.companion.keys.ownSigner
import app.score.companion.model.Phone
import app.score.companion.told.PhoneTelling
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext

open class CompanionApp : Application() {
    /** The activity on the screen; only it can show the system's question for a finger. */
    var front: Activity? = null

    /** The system asks who holds the phone. Where it asks for the PIN it may take the app from the screen, and that isn't leaving it. */
    val isAsking = MutableStateFlow(false)

    private val own by lazy { AndroidPhone(this) }
    /** Tests give it a made-up one. */
    open val phone: Phone get() = own
    val telling: PhoneTelling get() = own.telling

    /** Null too when the link can't be read now. */
    fun wayNow(): Way? = try { own.link()?.way } catch (_: IOException) { null }

    override fun onCreate() {
        super.onCreate()
        AppBuild.number = BuildConfig.VERSION_CODE
        AppBuild.signer = ownSigner()
        // Before the first page is drawn.
        wipeDrawn(this)
    }
}

private class AndroidPhone(private val app: CompanionApp) : Phone {
    private val keys = PhoneKeys(app)
    // Not in any backup, besides the rules of the manifest.
    private val sealed = listOf("link", "outbox", "told", "notes").map { File(app.noBackupFilesDir, it) }
    private val sealer = KeystoreSealer { sealed.any(File::exists) }
    private val store = LinkStore(sealed[0], sealer)
    override val vault = Vault(File(app.noBackupFilesDir, "files"))
    override val outbox = Outbox(SealedFile(sealed[1], sealer, OUTBOX), vault, System::currentTimeMillis, Dispatchers.IO)

    override val drafts = Drafts(SealedFile(sealed[3], sealer, NOTES), Vault(File(app.noBackupFilesDir, "note-files")), Dispatchers.IO)

    /** The ledger of what was told. Without a word of it, and sealed all the same. */
    private val told = SealedFile(sealed[2], sealer, TOLD)
    override val telling by lazy {
        PhoneTelling(app, object : LedgerStore {
            override fun read() = Ledger.read(told.read())
            // An empty one is none: it would keep the next link from a new key.
            override fun write(ledger: Ledger) = try {
                if (ledger == Ledger()) told.delete() else told.write(ledger.toBytes())
            } catch (e: GeneralSecurityException) {
                throw IOException(e)
            }
        }, { store.read()?.let { record -> keys.identity()?.let { record to it } } })
    }

    override val name: String = Build.MODEL.orEmpty()
    override val timezone: String get() = ZoneId.systemDefault().id
    override val hasScreenLock: Boolean get() = Finger.hasScreenLock(app)
    override val lock = AppLock(SystemClock::elapsedRealtime)
    override fun now(): Instant = Instant.now()
    override val isMetered: Boolean get() = app.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered

    override fun link(): LinkRecord? = store.read()
    override fun keep(record: LinkRecord) = store.write(record)
    override fun identity(): PhoneIdentity? = keys.identity()

    override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> {
        keys.forget()
        return keys.makeIdentity() to keys.makeApproval()?.let(::Second)
    }

    override fun mermaid() = app.assets.open(MERMAID).use { it.readBytes().decodeToString() }

    override fun looksAt(file: ByteArray, build: Int) = app.looksAt(file, build)

    override fun forget() {
        // One that fails doesn't keep the others.
        try {
            try { store.delete() } finally { told.delete() }
        } finally {
            try { sealer.forget() } finally { try { keys.forget() } finally { wipeDrawn(app) } }
        }
    }

    private companion object {
        /** As it was published; PromisesTest knows its sum. */
        const val MERMAID = "mermaid-13.0.0.min.js"
        /** A thousand long messages; then the phone says that it can't store more. */
        const val OUTBOX = 16L * 1024 * 1024
        const val TOLD = 1024L * 1024
        /** Each unsaved note with the text it came from. */
        const val NOTES = 32L * 1024 * 1024
    }

    override suspend fun approve(title: String, bytes: ByteArray, why: String): Signed = sign(title, why, bytes)

    private inner class Second(override val spki: ByteArray) : ApprovalKey {
        override suspend fun sign(bytes: ByteArray): Signed =
            sign("Link this phone", "From now on, each approval on this phone asks who holds it, like this.", bytes)
    }

    private suspend fun sign(title: String, why: String, bytes: ByteArray): Signed = withContext(Dispatchers.Main) {
        val activity = app.front ?: return@withContext Signed.Not(Failure(Why.NO_FINGER))
        app.isAsking.value = true
        try {
            when (val asked = Finger(activity).allow(keys.approvalSignature(), title, why, keys.approvalTakesPin())) {
                is Finger.Asked.Yes -> Signed.Good(checkNotNull(asked.signature).run { update(bytes); sign() })
                is Finger.Asked.No -> Signed.Not(asked.failure)
            }
        } catch (e: GeneralSecurityException) {
            Signed.Not(Failure(Why.FINGER_KEY, traceOf(e)))
        } catch (e: ProviderException) {
            Signed.Not(Failure(Why.FINGER_KEY, traceOf(e)))
        } finally {
            app.isAsking.value = false
        }
    }
}
