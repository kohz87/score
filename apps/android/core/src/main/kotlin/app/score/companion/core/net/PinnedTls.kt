package app.score.companion.core.net

import app.score.companion.core.link.sha256
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.Principal
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509ExtendedTrustManager
import okhttp3.ConnectionPool
import okhttp3.ConnectionSpec
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.TlsVersion

/** The phone's own key and the one certificate that carries it. In the app the private key is only a handle of the Keystore. */
class PhoneIdentity(val certificate: X509Certificate, val privateKey: PrivateKey) {
    val spki: ByteArray get() = certificate.publicKey.encoded

    /**
     * Whether the key signs as TLS asks it to: a hash that is made already. Android's TLS doesn't say that this was what failed, so it
     * is tried right after the key was made, and again when a handshake fails.
     */
    fun canSign(): Boolean = try {
        Signature.getInstance("NONEwithECDSA").run { initSign(privateKey); update(sha256(ByteArray(1))); sign() }.isNotEmpty()
    } catch (_: GeneralSecurityException) {
        false
    } catch (_: ProviderException) {
        false
    }
}

/** The other side has another key than the QR code said: it isn't this Score, whoever it is. */
class WrongKeyException : CertificateException("Another key")

/**
 * TLS 1.3 to the holder of one key. No authority, no name and no date counts, only the key: that is stricter than the web's
 * way, for nobody can hand out a certificate that passes here. There is no other way into the network in this app.
 */
class PinnedTls(private val scoreKey: ByteArray, private val identity: PhoneIdentity, private val plain: SocketFactory = Straight, private val isOnline: () -> Boolean = ::hasNetwork) {
    private val trust = OnlyScore(scoreKey)
    private val sockets = SSLContext.getInstance("TLSv1.3")
        .apply { init(arrayOf(OneKey(identity)), arrayOf(trust), null) }
        .socketFactory

    /** `connect`: until TCP and until TLS are there. `read`: until the next byte of an answer. */
    fun client(connectMs: Long, readMs: Long, watch: okhttp3.EventListener.Factory): OkHttpClient =
        OkHttpClient.Builder()
            .sslSocketFactory(sockets, trust)
            // The key was compared already; names say nothing here.
            .hostnameVerifier { _, _ -> true }
            .connectionSpecs(listOf(ONLY_TLS13))
            .protocols(listOf(Protocol.HTTP_1_1))
            .proxy(Proxy.NO_PROXY)
            .socketFactory(plain)
            .cookieJar(CookieJar.NO_COOKIES)
            .cache(null)
            .followRedirects(false)
            .followSslRedirects(false)
            // Which address comes next is decided in Door, in one place.
            .retryOnConnectionFailure(false)
            .connectionPool(ConnectionPool(1, 60, TimeUnit.SECONDS))
            .connectTimeout(connectMs, TimeUnit.MILLISECONDS)
            .readTimeout(readMs, TimeUnit.MILLISECONDS)
            .writeTimeout(readMs, TimeUnit.MILLISECONDS)
            .eventListenerFactory(watch)
            .build()

    /** Score's whole public key, which linking needs before it says anything; or why it can't be had. */
    fun keyOf(address: Address, connectMs: Int, handshakeMs: Int): KeyOf {
        var isThere = false
        return try {
            Socket(Proxy.NO_PROXY).use { plain ->
                plain.connect(InetSocketAddress(address.host, address.port), connectMs)
                isThere = true
                plain.soTimeout = handshakeMs
                (sockets.createSocket(plain, address.host, address.port, true) as SSLSocket).use { tls ->
                    tls.enabledProtocols = arrayOf("TLSv1.3")
                    tls.startHandshake()
                    KeyOf.Found(tls.session.peerCertificates.first().publicKey.encoded)
                }
            }
        } catch (e: IOException) {
            KeyOf.Not(whyNot(e, isThere))
        }
    }

    sealed interface KeyOf {
        class Found(val spki: ByteArray) : KeyOf
        class Not(val failure: Failure) : KeyOf
    }

    /** Before TLS was up. `isThere`: somebody took the connection. */
    fun whyNot(e: IOException, isThere: Boolean): Failure = Failure(
        when {
            e.chain().any { it is CertificateException } -> Why.STRANGER
            !isThere -> if (isOnline()) Why.NO_ANSWER else Why.NO_NETWORK
            !identity.canSign() -> Why.CANT_SIGN
            else -> Why.NOT_SECURED
        },
        traceOf(e),
    )

    private companion object {
        val ONLY_TLS13 = ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS).tlsVersions(TlsVersion.TLS_1_3).build()
    }
}

/** `NO_PROXY` keeps OkHttp from choosing a proxy, not Java: a plain `Socket()` asks the system's selector for a SOCKS one. */
private object Straight : SocketFactory() {
    override fun createSocket() = Socket(Proxy.NO_PROXY)
    override fun createSocket(host: String?, port: Int): Socket = createSocket().apply { connect(InetSocketAddress(host, port)) }
    override fun createSocket(host: InetAddress?, port: Int): Socket = createSocket().apply { connect(InetSocketAddress(host, port)) }
    override fun createSocket(host: String?, port: Int, from: InetAddress?, fromPort: Int) = createSocket(host, port)
    override fun createSocket(host: InetAddress?, port: Int, from: InetAddress?, fromPort: Int) = createSocket(host, port)
}

/** Compares the key and nothing else. TLS proves that the other side holds it. */
private class OnlyScore(private val scoreKey: ByteArray) : X509ExtendedTrustManager() {
    private fun check(chain: Array<out X509Certificate>?) {
        val key = chain?.firstOrNull()?.publicKey?.encoded ?: throw WrongKeyException()
        if (!MessageDigest.isEqual(sha256(key), scoreKey)) throw WrongKeyException()
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, type: String?) = check(chain)
    override fun checkServerTrusted(chain: Array<out X509Certificate>?, type: String?, socket: Socket?) = check(chain)
    override fun checkServerTrusted(chain: Array<out X509Certificate>?, type: String?, engine: SSLEngine?) = check(chain)

    // The phone is never the server.
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, type: String?): Unit = throw WrongKeyException()
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, type: String?, socket: Socket?): Unit = throw WrongKeyException()
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, type: String?, engine: SSLEngine?): Unit = throw WrongKeyException()
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

/** Brings the one certificate, never a chain: Score refuses two. */
private class OneKey(private val identity: PhoneIdentity) : X509ExtendedKeyManager() {
    override fun chooseClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = ALIAS
    override fun chooseEngineClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?) = ALIAS
    override fun getClientAliases(type: String?, issuers: Array<out Principal>?) = arrayOf(ALIAS)
    override fun getCertificateChain(alias: String?) = arrayOf(identity.certificate)
    override fun getPrivateKey(alias: String?) = identity.privateKey
    override fun chooseServerAlias(type: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
    override fun getServerAliases(type: String?, issuers: Array<out Principal>?): Array<String>? = null

    private companion object {
        const val ALIAS = "phone"
    }
}
