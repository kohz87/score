package app.score.companion

import android.app.Activity
import android.app.Application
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
import app.score.companion.core.talk.Outbox
import app.score.companion.keys.Finger
import app.score.companion.keys.KeystoreSealer
import app.score.companion.keys.PhoneKeys
import app.score.companion.model.Phone
import java.io.File
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class CompanionApp : Application() {
    /** The activity on the screen; only it can show the system's question for a finger. */
    var front: Activity? = null

    val phone: Phone by lazy { AndroidPhone(this) }

    override fun onCreate() {
        super.onCreate()
        AppBuild.number = BuildConfig.VERSION_CODE
    }
}

private class AndroidPhone(private val app: CompanionApp) : Phone {
    private val keys = PhoneKeys(app)
    // Not in any backup, besides the rules of the manifest.
    private val sealed = listOf("link", "outbox").map { File(app.noBackupFilesDir, it) }
    private val sealer = KeystoreSealer { sealed.any(File::exists) }
    private val store = LinkStore(sealed[0], sealer)
    override val vault = Vault(File(app.noBackupFilesDir, "files"))
    override val outbox = Outbox(SealedFile(sealed[1], sealer, OUTBOX), vault, System::currentTimeMillis, Dispatchers.IO)

    override val name: String = Build.MODEL.orEmpty()
    override val timezone: String get() = ZoneId.systemDefault().id
    override val hasScreenLock: Boolean get() = Finger.hasScreenLock(app)
    override val lock = AppLock(SystemClock::elapsedRealtime)
    override fun now(): Instant = Instant.now()

    override fun link(): LinkRecord? = store.read()
    override fun keep(record: LinkRecord) = store.write(record)
    override fun identity(): PhoneIdentity? = keys.identity()

    override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> {
        keys.forget()
        return keys.makeIdentity() to keys.makeApproval()?.let(::Second)
    }

    override fun forget() {
        // One that fails doesn't keep the others.
        try {
            store.delete()
        } finally {
            try { sealer.forget() } finally { keys.forget() }
        }
    }

    private companion object {
        /** A thousand long messages; then the phone says that it can't store more. */
        const val OUTBOX = 16L * 1024 * 1024
    }

    private inner class Second(override val spki: ByteArray) : ApprovalKey {
        override suspend fun sign(bytes: ByteArray): Signed = withContext(Dispatchers.Main) {
            val activity = app.front ?: return@withContext Signed.Not(Failure(Why.NO_FINGER))
            try {
                val asked = Finger(activity).allow(
                    keys.approvalSignature(), "Link this phone", "From now on, each approval on this phone asks for your fingerprint or face like this.",
                )
                when (asked) {
                    is Finger.Asked.Yes -> Signed.Good(checkNotNull(asked.signature).run { update(bytes); sign() })
                    is Finger.Asked.No -> Signed.Not(asked.failure)
                }
            } catch (e: GeneralSecurityException) {
                Signed.Not(Failure(Why.FINGER_KEY, traceOf(e)))
            } catch (e: ProviderException) {
                Signed.Not(Failure(Why.FINGER_KEY, traceOf(e)))
            }
        }
    }
}
