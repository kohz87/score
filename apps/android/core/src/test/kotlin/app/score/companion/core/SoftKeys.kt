package app.score.companion.core

import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.net.PhoneIdentity
import java.net.InetAddress
import java.net.ServerSocket
import java.security.Signature
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import kotlin.concurrent.thread
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate

/** A phone with keys in software, in place of the Keystore. */
fun softIdentity(): PhoneIdentity = held("phone").let { PhoneIdentity(it.certificate, it.keyPair.private) }

/** The second key without a question. */
class SoftApproval : ApprovalKey {
    private val key = held("approval")
    override val spki: ByteArray = key.certificate.publicKey.encoded
    override suspend fun sign(bytes: ByteArray): Signed =
        Signed.Good(Signature.getInstance("SHA256withECDSA").apply { initSign(key.keyPair.private); update(bytes) }.sign())
}

fun held(name: String): HeldCertificate = HeldCertificate.Builder().ecdsa256().commonName(name).build()

val HeldCertificate.keyHash: ByteArray get() = app.score.companion.core.link.sha256(certificate.publicKey.encoded)

/** A door on 127.0.0.1 that shakes hands with everybody and then does what `then` says. */
class HangingUp(own: HeldCertificate, versions: Array<String> = arrayOf("TLSv1.3"), wantsKey: Boolean = false, private val then: (SSLSocket) -> Unit) : AutoCloseable {
    val met = AtomicInteger()
    private val socket: ServerSocket = HandshakeCertificates.Builder().heldCertificate(own).addInsecureHost("127.0.0.1").build()
        .sslContext().serverSocketFactory.createServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        .also { (it as SSLServerSocket).run { enabledProtocols = versions; wantClientAuth = wantsKey } }
    val port get() = socket.localPort

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val one = runCatching { socket.accept() as SSLSocket }.getOrNull() ?: break
                runCatching { one.startHandshake(); met.incrementAndGet(); then(one) }
                runCatching { one.close() }
            }
        }
    }

    override fun close() = socket.close()
}
