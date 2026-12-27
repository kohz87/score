package app.score.companion.core.net

import java.io.EOFException
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NetworkInterface
import java.net.NoRouteToHostException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.GeneralSecurityException
import java.security.InvalidKeyException
import java.security.KeyStoreException
import java.security.ProviderException
import java.security.SignatureException
import java.security.cert.CertificateException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLProtocolException

/** Why linking or connecting ended. Each has a sentence in the app and a short code; docs/ANDROID.md lists the codes. */
enum class Why(val code: String) {
    NO_NETWORK("N1"),
    /** No address answers. */
    NO_ANSWER("N2"),
    /** Somebody answered who doesn't have the key, or doesn't know the secret. */
    STRANGER("N3"),
    /** Somebody is there, and the secure connection with them failed. */
    NOT_SECURED("N4"),
    /** This phone's key can't sign, so no secure connection can be made at all. */
    CANT_SIGN("N5"),

    /** Score hung up: the code ran out, or another phone used it. */
    CODE_OVER("L1"),
    /** No was pressed in Score, or the page with the code was closed. */
    SAID_NO("L2"),
    /** Score no longer answered while its number was shown. */
    LOST("L3"),
    /** The question for the finger was closed. */
    NO_FINGER("L4"),
    FINGER_LOCKED("L5"),
    /** The key that needs the finger can't be used. */
    FINGER_KEY("L6"),
    NO_KEYS("L7"),
    NOT_STORED("L8"),
}

/** `trace`: which kinds of error it was, a letter each. Never their words, for those can hold an address. */
data class Failure(val why: Why, val trace: String = "") {
    val code: String get() = if (trace.isEmpty()) why.code else "${why.code}-$trace"

    /** The time for the whole of it was over, while something still went. */
    val isTooSlow: Boolean get() = why == Why.NO_ANSWER && trace.startsWith('I')

    /** The same, or nothing went at all for as long as this phone waits. */
    val isLate: Boolean get() = isTooSlow || (why == Why.NO_ANSWER && trace.startsWith('T'))
}

/** Thrown when a key was made and signs nothing. */
class KeyCantSign : GeneralSecurityException("This key can’t sign")

fun Throwable.chain(): Sequence<Throwable> = generateSequence(this) { it.cause }.take(8)

/** The special ones before those they are a kind of. */
fun traceOf(e: Throwable): String = e.chain().map {
    when (it) {
        is ConnectException -> 'C'
        is NoRouteToHostException -> 'R'
        is UnknownHostException -> 'U'
        is SocketTimeoutException -> 'T'
        is InterruptedIOException -> 'I'
        is SocketException -> 'X'
        is EOFException -> 'E'
        is SSLHandshakeException -> 'H'
        is SSLProtocolException -> 'P'
        is SSLException -> 'S'
        is CertificateException -> 'Z'
        is KeyCantSign -> 'N'
        is InvalidKeyException -> 'K'
        is SignatureException -> 'G'
        is KeyStoreException -> 'W'
        is ProviderException -> 'V'
        else -> 'O'
    }
}.joinToString("")

/** Score is reached by IPv4 only. Not asked of Android, which would want one more right for it. */
fun hasNetwork(): Boolean = try {
    NetworkInterface.getNetworkInterfaces()?.asSequence().orEmpty().any { one ->
        one.isUp && !one.isLoopback && one.inetAddresses.asSequence().any { it.address.size == 4 && !it.isLinkLocalAddress }
    }
} catch (_: IOException) {
    // Unknown, so that sentence isn't said.
    true
}
