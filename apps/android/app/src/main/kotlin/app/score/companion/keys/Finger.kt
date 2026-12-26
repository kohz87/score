package app.score.companion.keys

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import java.security.Signature
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

/** The system's own question. The app never sees a finger or a face, only yes or no. */
class Finger(private val activity: Activity) {
    sealed interface Asked {
        class Yes(val signature: Signature?) : Asked
        class No(val failure: Failure) : Asked
    }

    /** Lets this one signature happen. `pinWillDo`: the key was made so that the phone's PIN counts as well; Android has its own way back then. */
    suspend fun allow(signature: Signature, title: String, why: String, pinWillDo: Boolean): Asked =
        ask(BiometricPrompt.CryptoObject(signature)) {
            setTitle(title).setDescription(why)
            if (pinWillDo && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
            else {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setAllowedAuthenticators(BIOMETRIC_STRONG)
                setNegativeButton("Cancel", activity.mainExecutor) { _, _ -> it() }
            }
        }

    /** Opens the app. The phone's PIN will do as well, as on its lock screen. */
    suspend fun unlock(): Boolean = ask(null) {
        setTitle("Unlock Score")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
        } else {
            @Suppress("DEPRECATION") // The only way on Android 10.
            setDeviceCredentialAllowed(true)
        }
    } is Asked.Yes

    private suspend fun ask(
        crypto: BiometricPrompt.CryptoObject?,
        words: BiometricPrompt.Builder.(cancel: () -> Unit) -> Unit,
    ): Asked = suspendCancellableCoroutine { waiting ->
        val end = { asked: Asked -> if (waiting.isActive) waiting.resume(asked) }
        val cancel = CancellationSignal()
        waiting.invokeOnCancellation { cancel.cancel() }
        val prompt = BiometricPrompt.Builder(activity).apply { words { end(Asked.No(Failure(Why.NO_FINGER))) } }.build()
        val heard = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = end(Asked.Yes(result.cryptoObject?.signature))

            // A finger that doesn't fit isn't the end; the system asks again and says so itself.
            override fun onAuthenticationError(code: Int, words: CharSequence?) = end(Asked.No(whyNoFinger(code)))
        }
        if (crypto == null) prompt.authenticate(cancel, activity.mainExecutor, heard)
        else prompt.authenticate(crypto, cancel, activity.mainExecutor, heard)
    }

    companion object {
        /** Without a screen lock the phone has nothing to ask for, and the app opens as everything else on it does. */
        fun hasScreenLock(context: Context) = context.getSystemService(KeyguardManager::class.java).isDeviceSecure
    }
}

/** What Android's question ended with. Its number goes into the short code. */
internal fun whyNoFinger(code: Int): Failure = Failure(
    when (code) {
        BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT, BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT -> Why.FINGER_LOCKED
        BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT -> Why.NO_FINGER
        else -> Why.FINGER_KEY
    },
    "$code",
)
