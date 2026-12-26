package app.score.companion.keys

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import app.score.companion.core.keep.CantRead
import app.score.companion.core.net.KeyCantSign
import app.score.companion.core.net.PhoneIdentity
import java.math.BigInteger
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.UnrecoverableKeyException
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import javax.security.auth.x500.X500Principal

/** The two keys of this phone. They are made in the Keystore and never leave it: the app holds only handles. */
class PhoneKeys(private val context: Context) {
    private val store: KeyStore get() = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    private val hasSecureChip get() = context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)

    /** For TLS: who this phone is. Null when there is none. Throws CantRead when the Keystore can't say. */
    fun identity(): PhoneIdentity? = try {
        (store.getKey(TLS, null) as? PrivateKey)?.let { PhoneIdentity(store.getCertificate(TLS) as X509Certificate, it) }
    } catch (e: GeneralSecurityException) {
        throw CantRead(e)
    } catch (e: ProviderException) {
        throw CantRead(e)
    }

    /** Tried at once: some secure chips say yes and then can't sign as TLS asks. Throws when no key of this phone can. */
    fun makeIdentity(): PhoneIdentity = firstThatWorks(hasSecureChip) { inChip ->
        generate(tlsKey(inChip))
        usable(::identity)?.takeIf(PhoneIdentity::canSign) ?: throw KeyCantSign()
    }

    /** Whether this phone can ask who holds it: by a strong fingerprint or face, and from Android 11 on by its PIN as well. */
    fun canApprove(): Boolean {
        val manager = context.getSystemService(BiometricManager::class.java)
        @Suppress("DEPRECATION") // The only way on Android 10.
        val can = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) manager.canAuthenticate(BIOMETRIC_STRONG or DEVICE_CREDENTIAL) else manager.canAuthenticate()
        return can == BiometricManager.BIOMETRIC_SUCCESS
    }

    /** For approvals. Null: this phone can't have one. It can't be tried without the finger, which linking asks for at once. */
    fun makeApproval(): ByteArray? {
        if (!canApprove()) return null
        return usable {
            firstThatWorks(hasSecureChip) { inChip ->
                generate(approvalKey(inChip))
                store.getCertificate(APPROVE).publicKey.encoded
            }
        }
    }

    /** Ready for the system's prompt, which alone can make it sign. Throws when the key is gone, for example after a new finger. */
    fun approvalSignature(): Signature {
        val key = store.getKey(APPROVE, null) as? PrivateKey ?: throw UnrecoverableKeyException("No such key")
        return Signature.getInstance("SHA256withECDSA").apply { initSign(key) }
    }

    /** Whether the key takes the PIN too. One that was made by an older app, or on Android 10, doesn't, and the question has to fit the key. */
    fun approvalTakesPin(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
        val key = store.getKey(APPROVE, null) as? PrivateKey ?: return false
        val info = KeyFactory.getInstance(key.algorithm, KEYSTORE).getKeySpec(key, KeyInfo::class.java)
        return info.userAuthenticationType and KeyProperties.AUTH_DEVICE_CREDENTIAL != 0
    }

    fun forget() {
        val keys = store
        for (alias in listOf(TLS, APPROVE)) if (keys.containsAlias(alias)) keys.deleteEntry(alias)
    }

    private fun generate(spec: KeyGenParameterSpec) {
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply { initialize(spec) }.generateKeyPair()
    }
}

private const val TLS = "score-tls"
private const val APPROVE = "score-approve"

/** In the secure chip first, when there is one, then without it. What the last try threw goes on. */
internal fun <T> firstThatWorks(hasSecureChip: Boolean, make: (inChip: Boolean) -> T): T =
    (if (hasSecureChip) usable { make(true) } else null) ?: make(false)

/** Android's own TLS hashes by itself and asks for a signature over the hash as it is: `DIGEST_NONE`. */
internal fun tlsKey(inChip: Boolean): KeyGenParameterSpec =
    signingKey(TLS, inChip).setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256).build()

/**
 * Each signature needs the finger, the face or the phone's PIN: whoever can open the phone can add a finger anyway, so the PIN gives nothing
 * away. On Android 10 a key can't take the PIN for each use; there it is the finger alone. It isn't bound to the unlocked phone besides:
 * before Android 15 a phone that was unlocked by a weaker face keeps such a key shut, and the finger is asked for anyway.
 */
internal fun approvalKey(inChip: Boolean): KeyGenParameterSpec = signingKey(APPROVE, inChip)
    .setDigests(KeyProperties.DIGEST_SHA256)
    .setUserAuthenticationRequired(true)
    .setInvalidatedByBiometricEnrollment(true)
    // 0 seconds: for each use. On Android 10 that is what "required" means by itself.
    .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL) }
    .build()

private fun signingKey(alias: String, inChip: Boolean) = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
    // Without a challenge the Keystore gives one certificate signed by itself, and no chain that names the phone.
    .setCertificateSubject(X500Principal("CN=phone"))
    .setCertificateSerialNumber(BigInteger.ONE)
    .setIsStrongBoxBacked(inChip)

internal const val KEYSTORE = "AndroidKeyStore"

/** The Keystore fails in two families of exceptions; both mean that this key can't be used. */
internal fun <T> usable(block: () -> T?): T? = try {
    block()
} catch (_: ProviderException) {
    null
} catch (_: GeneralSecurityException) {
    null
} catch (_: CantRead) {
    null
}
