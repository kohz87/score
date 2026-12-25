package app.score.companion.core.net

import app.score.companion.core.AppBuild
import java.io.IOException
import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.EventListener
import okhttp3.Handshake
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** What one try at one address brought. */
sealed interface Attempt {
    class Answer(val status: Int, val isJson: Boolean, val body: String) : Attempt

    /** Nobody there who answers in time and is Score. A stranger at this address, a computer of another network, heard nothing. */
    data class Silence(val failure: Failure) : Attempt

    /** It was Score, by its key, and it hung up without a word: this phone isn't linked any more, or it was that moment. */
    data object ShutOut : Attempt
}

/** One request, for any address. */
class Ask(val method: String, val path: String, val json: String? = null, val query: String? = null)

/** What happened on the way, since an IOException doesn't say how far it got. */
private class Trace {
    var isNew = false
    /** Somebody took the connection. */
    var isThere = false
    var secured = false
    var answered = false
}

/** The way to one address. */
interface Road {
    suspend fun ask(ask: Ask): Attempt
    fun close()
}

/** Over TLS with the pinned key: the only road there is outside the tests. */
class Line(private val address: Address, private val tls: PinnedTls, times: Times) : Road {
    class Times(val connectMs: Long, val readMs: Long)

    private val client: OkHttpClient = tls.client(times.connectMs, times.readMs) { call -> Watch(call.request().tag(Trace::class.java)!!) }
        .newBuilder().callTimeout(times.connectMs + 2 * times.readMs, TimeUnit.MILLISECONDS).build()

    override suspend fun ask(ask: Ask): Attempt {
        val (attempt, trace) = once(ask)
        // A connection that lay still may have ended meanwhile, and that says nothing. A new one does.
        if (attempt is Attempt.Answer || trace.isNew) return attempt
        client.connectionPool.evictAll()
        return once(ask).first
    }

    override fun close() {
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
    }

    private suspend fun once(ask: Ask): Pair<Attempt, Trace> {
        val trace = Trace()
        val url = HttpUrl.Builder().scheme("https").host(address.host).port(address.port).encodedPath(ask.path).encodedQuery(ask.query).build()
        val body = ask.json?.toRequestBody(JSON)
        val request = Request.Builder().url(url).method(ask.method, body)
            .header("x-score-app", AppBuild.number.toString())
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
                        response.use(::read)
                    } catch (e: IOException) {
                        whatWasIt(e, trace)
                    }
                    waiting.resume(attempt to trace)
                }
            })
        }
    }

    private fun read(response: Response): Attempt {
        if (response.code == HttpURLConnection.HTTP_NO_CONTENT) return Attempt.Answer(response.code, false, "")
        val source = response.body.source()
        if (source.request(LARGEST + 1)) throw IOException("Too large")
        val isJson = response.body.contentType()?.let { it.type == "application" && it.subtype == "json" } == true
        return Attempt.Answer(response.code, isJson, source.readUtf8())
    }

    private companion object {
        const val LARGEST = 4L * 1024 * 1024
        val JSON = "application/json".toMediaType()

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

        override fun responseHeadersEnd(call: Call, response: Response) {
            trace.answered = true
        }
    }
}
