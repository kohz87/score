package app.score.companion.model

import android.os.Build
import app.score.companion.BuildConfig
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why

/** What went wrong, in a sentence, and the small line under it that a person can read out: see "The short codes" in docs/ANDROID.md. */
data class Ended(val sentence: String, val details: String? = null)

/** What is left to do after the phone gave up its link. `isKnown`: Score knows of it. `isForgotten`: and has forgotten all that was to be forgotten. */
fun unlinkedWith(isKnown: Boolean, isForgotten: Boolean): Ended? = listOfNotNull(
    if (isKnown) null else "This phone forgot its link, but Score wasn’t reached. Remove the phone there too: Settings › Devices.",
    if (isForgotten) null else "Something you pressed Forget on may still be remembered. Look for it on the web, under Knowledge.",
).ifEmpty { null }?.let { Ended(it.joinToString(" ")) }

/** Android's number and the app's are added, for they decide most. No address, no name, no key. */
fun detailsOf(failure: Failure): String = "${failure.code}-A${Build.VERSION.SDK_INT}-${BuildConfig.VERSION_CODE}"

private const val AGAIN = "Then make a new code in Score and scan it."

/** Linking ended without a link. */
fun linkingEnded(failure: Failure) = Ended(
    when (failure.why) {
        Why.NO_NETWORK -> "This phone has no network. Switch its Wi-Fi on. $AGAIN"
        Why.NO_ANSWER -> "Your Score didn’t answer. This phone has to be in the same Wi-Fi as your computer, and the computer’s firewall may be in the way. $AGAIN"
        Why.STRANGER -> "Somebody else answered, not your Score. Nothing was linked. Make a new code in Score and scan it."
        Why.NOT_SECURED -> "Your computer was reached, but the secure connection failed. Make a new code in Score and scan it. If it happens again, send the details below."
        Why.CANT_SIGN -> "This phone made a key, but the key can’t sign, so no secure connection is possible. Restart the phone. $AGAIN"
        Why.CODE_OVER -> "This code is too old, or another phone used it. Make a new code in Score and scan it."
        Why.SAID_NO -> "Score said no: No was pressed there, the page was closed, or the time ran out. Make a new code there and scan it."
        Why.LOST -> "Score stopped answering while it showed the number. Is this phone still in the Wi-Fi? $AGAIN"
        Why.NO_FINGER -> "You closed the question for your fingerprint, face or PIN. Linking needs it once. Make a new code in Score and scan it."
        Why.FINGER_LOCKED -> "The fingerprint reader is locked after too many tries. Lock the phone and unlock it with your PIN. $AGAIN"
        Why.FINGER_KEY -> "This phone couldn’t use its approval key. Restart the phone. $AGAIN"
        Why.NO_KEYS -> "This phone couldn’t make its keys. Restart the phone. $AGAIN"
        Why.NOT_STORED -> "This phone couldn’t store the link. Look whether its storage is full. $AGAIN"
    },
    detailsOf(failure),
)

/** A linked phone doesn't reach Score. The next try comes by itself. */
fun notReached(failure: Failure): String = when (failure.why) {
    Why.NO_NETWORK -> "This phone has no network."
    Why.STRANGER -> "Another computer answered at Score’s address, not your Score. This phone may be in another network."
    Why.NOT_SECURED -> "The computer was reached, but the secure connection failed."
    Why.CANT_SIGN -> "This phone’s key can’t sign any more. Restart the phone. If that doesn’t help, unlink it under You › This phone and link it again."
    else -> "Score didn’t answer. Your computer may be off, or this phone is in another network."
}
