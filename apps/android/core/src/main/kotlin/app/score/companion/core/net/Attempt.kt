package app.score.companion.core.net

import app.score.companion.core.AppBuild
import java.io.IOException
import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.util.concurrent.TimeUnit
import kotlin.concurrent.Volatile
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.EventListener
import okhttp3.Handshake
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink

/** What one try at one address brought. */
sealed interface Attempt {
    /** `says`: what Score tells of a file in its head, by names that begin with `x-score-`. */
    class Answer(
        val status: Int, val isJson: Boolean, val body: String, val file: ByteArray? = null, val tag: String? = null, val says: Map<String, String> = emptyMap(),
    ) : Attempt

    /** Nobody there who answers in time and is Score. A stranger at this address, a computer of another network, heard nothing. */
    data class Silence(val failure: Failure) : Attempt

    /** It was Score, by its key, and it hung up without a word: this phone isn't linked any more, or it was that moment. */
    data object ShutOut : Attempt
}

/** What Score takes and gives, and a little room. */
private const val LARGEST_FILE = 26L * 1024 * 1024

/** The bytes of a file on their way to Score, written anew for each try. */
interface Outgoing {
    val size: Long

    /** Throws IOException when they can't be read any more. */
    fun writeTo(sink: BufferedSink)
}

/** One request, for any address. `wantsFile`: the answer is the bytes of a file, not JSON. */
class Ask(
    val method: String, val path: String, val json: String? = null, val query: String? = null,
    val file: Outgoing? = null, val wantsFile: Boolean = false,
    /** Only one page shows it, and when Score takes too long over it, the phone doesn't ask it again right away. */
    val isOfOnePage: Boolean = false,
    /** A larger file isn't taken. */
    val mostBytes: Long = LARGEST_FILE,
) {
    /** At least its first line went to Score, and to nobody else. While this is false Score knows nothing of it, whatever went wrong. */
    @Volatile
    var mayHaveArrived = false
        internal set

    /** Score's own clock when it answered, in milliseconds; null: it didn't say. */
    @Volatile
    var answeredAt: Long? = null
        internal set

    /** Score has it, and the time for it is over. Begun anew, here or at another address, it would only take as long again. */
    internal fun isOver(with: Attempt): Boolean = mayHaveArrived && with is Attempt.Silence &&
        ((isOfOnePage && with.failure.isLate) || (file != null && with.failure.isTooSlow))
}

/** What happened on the way, since an IOException doesn't say how far it got. */
private class Trace(val ask: Ask) {
    var isNew = false
    /** Somebody took the connection. */
    var isThere = false
    var secured = false
    var answered = false
}

/** The way to one address. */
interface Road {
    suspend fun ask(ask: Ask): Attempt

    /**
     * An answer that goes on: `hear` gets each line, on a thread of the connection. It ends when the connection does; an `Answer` of 200
     * says that it had begun.
     */
    suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt = Attempt.Silence(Failure(Why.NO_ANSWER))
    fun close()
}

/** Over TLS with the pinned key: the only road there is outside the tests. */
class Line(private val address: Address, private val tls: PinnedTls, times: Times) : Road {
    /** `callMs`: for the whole of it; 0 for one without an end. */
    class Times(val connectMs: Long, val readMs: Long, val callMs: Long = connectMs + 2 * readMs)

    private val client: OkHttpClient = tls.client(times.connectMs, times.readMs) { call -> Watch(call.request().tag(Trace::class.java)!!) }
        .newBuilder().callTimeout(times.callMs, TimeUnit.MILLISECONDS).build()

    override suspend fun ask(ask: Ask): Attempt = twice(ask) { read(it, ask) }

    override suspend fun follow(ask: Ask, opened: () -> Unit, hear: (String) -> Unit): Attempt = twice(ask) { response ->
        val type = response.body.contentType()
        if (response.code != HttpURLConnection.HTTP_OK || type?.type != "text" || type.subtype != "event-stream") return@twice read(response, ask)
        opened()
        val source = response.body.source()
        try {
            while (true) hear(source.readUtf8LineStrict(LONGEST_LINE))
            @Suppress("UNREACHABLE_CODE") throw IOException()
        } catch (_: IOException) {
            // However it ended: what was heard until then counts.
            Attempt.Answer(response.code, false, "")
        }
    }

    private suspend fun twice(ask: Ask, read: (Response) -> Attempt): Attempt {
        val (attempt, trace) = once(ask, read)
        // A connection that lay still may have ended meanwhile, and that says nothing. A new one does.
        if (attempt is Attempt.Answer || trace.isNew || (ask.isOfOnePage && ask.isOver(attempt))) return attempt
        withContext(Dispatchers.IO) { client.connectionPool.evictAll() }
        return once(ask, read).first
    }

    /** TLS says goodbye when it ends, and Android ends an app that writes to the network on the thread of its screen. */
    override fun close() = client.dispatcher.executorService.execute {
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
    }

    private suspend fun once(ask: Ask, read: (Response) -> Attempt): Pair<Attempt, Trace> {
        val trace = Trace(ask)
        val url = HttpUrl.Builder().scheme("https").host(address.host).port(address.port).encodedPath(ask.path).encodedQuery(ask.query).build()
        val body = ask.json?.toRequestBody(JSON) ?: ask.file?.let(::FileBody)
        val request = Request.Builder().url(url).method(ask.method, body)
            .header("x-score-app", AppBuild.number.toString())
            .apply { AppBuild.signer?.let { header("x-score-app-key", it) } }
            // Never unpacked, so an answer is never larger than what came.
            .header("accept-encoding", "identity")
            .header("user-agent", "score-app")
            .tag(Trace::class.java, trace)
            .build()
        return suspendCancellableCoroutine { waiting ->
            val call = client.newCall(request)
            waiting.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = waiting.resume(whatWasIt(e, trace) to trace)

                override fun onResponse(call: Call, response: Response) {
                    val attempt = try {
                        response.use(read)
                    } catch (e: IOException) {
                        whatWasIt(e, trace)
                    }
                    waiting.resume(attempt to trace)
                }
            })
        }
    }

    private fun read(response: Response, ask: Ask): Attempt {
        ask.answeredAt = response.headers.getDate("date")?.time
        if (response.code == HttpURLConnection.HTTP_NO_CONTENT) return Attempt.Answer(response.code, false, "", tag = response.header("etag"))
        val source = response.body.source()
        if (ask.wantsFile && response.isSuccessful) {
            if (source.request(ask.mostBytes + 1)) throw IOException("Too large")
            val says = response.headers.toMap().mapKeys { it.key.lowercase() }.filterKeys { it.startsWith("x-score-") }
            return Attempt.Answer(response.code, false, "", source.readByteArray(), response.header("etag"), says)
        }
        if (source.request(LARGEST + 1)) throw IOException("Too large")
        val isJson = response.body.contentType()?.let { it.type == "application" && it.subtype == "json" } == true
        return Attempt.Answer(response.code, isJson, source.readUtf8())
    }

    private companion object {
        const val LARGEST = 4L * 1024 * 1024
        const val LONGEST_LINE = 1024L * 1024
        val JSON = "application/json".toMediaType()
        val BYTES = "application/octet-stream".toMediaType()
    }

    private class FileBody(private val file: Outgoing) : RequestBody() {
        override fun contentType() = BYTES
        override fun contentLength() = file.size
        override fun writeTo(sink: BufferedSink) = file.writeTo(sink)
    }

    private fun whatWasIt(e: IOException, trace: Trace): Attempt = when {
        !trace.secured -> Attempt.Silence(tls.whyNot(e, trace.isThere))
        e is InterruptedIOException || trace.answered -> Attempt.Silence(Failure(Why.NO_ANSWER, traceOf(e)))
        else -> Attempt.ShutOut
    }

    private class Watch(private val trace: Trace) : EventListener() {
        override fun connectStart(call: Call, inetSocketAddress: java.net.InetSocketAddress, proxy: java.net.Proxy) {
            trace.isNew = true
        }

        override fun secureConnectStart(call: Call) {
            trace.isThere = true
        }

        override fun secureConnectEnd(call: Call, handshake: Handshake?) {
            trace.secured = true
        }

        /** Only now, when the key was compared and is Score's, a word of the request leaves the phone. */
        override fun requestHeadersStart(call: Call) {
            trace.ask.mayHaveArrived = true
        }

        override fun responseHeadersEnd(call: Call, response: Response) {
            trace.answered = true
        }
    }
}
