package app.score.companion.drawn

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.view.ActionMode
import android.view.ContextThemeWrapper
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebViewRenderProcess
import android.webkit.WebViewRenderProcessClient
import android.widget.FrameLayout
import app.score.companion.R
import app.score.companion.core.drawn.Served
import app.score.companion.model.Canvas
import app.score.companion.model.Drawings
import app.score.companion.model.Face
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONException
import org.json.JSONObject

/** Nobody has this name, and nobody is asked for it: the view itself answers, once. */
private const val PAGE = "https://drawn.invalid/"
private const val ASK_MS = 150L
private const val MOST_SVG = 2_000_000

/** Asks the frame inside, and gives what it said to the last question. The frame is hostile: of a page only one of two words counts. */
private fun question(word: String, heard: String) = """(() => {
  const at = window.scoreHeard ??= (addEventListener('message', (event) => { if (event.source === frames[0]) { const data = event.data; at.last = $heard } }), {})
  frames[0].postMessage('$word', '*')
  return at.last ?? null
})()"""
private val ROOM = question("room?", "data === 'goes on'")
private val MADE = question("made?", "typeof data === 'object' && data !== null ? { state: String(data.state).slice(0, 10), svg: typeof data.svg === 'string' && data.svg.length <= $MOST_SVG ? data.svg : null } : null")

/**
 * One page of an agent, behind Score's walls (`Walls`) and behind Android's: it has no way to a network, to files, to the app or to another app, and keeps nothing.
 * See docs/threats/android-app.md. `isOpen`: it fills the screen, and two fingers make it larger.
 */
@SuppressLint("ViewConstructor")
class DrawnView(context: Context, private val id: Any, private val face: Face.Draws, private val isOpen: Boolean, private val drawings: Drawings) : FrameLayout(context), Canvas {
    private var web: WebView? = null
    private var goesOn = false

    init {
        // A phone whose WebView is missing, or is being replaced at this moment, throws something else in each version of Android.
        @Suppress("TooGenericExceptionCaught")
        try {
            // Android opens windows of its own for a page, such as one to choose a day, and it opens them on a screen. This view knows none. By Score's
            // theme the page still learns whether it is dark.
            val made = Walled(ContextThemeWrapper(context.applicationContext, R.style.Theme_Score), face, isOpen, Hears())
            web = made
            // The walls of Android stand between two processes. An old phone may draw in the app's own, and there nothing of an agent is drawn.
            checkNotNull(made.webViewRenderProcess) { "no process of its own" }
            addView(made, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            drawings.begins(id, face.n, this)
            Nowhere.lead(context.mainExecutor) { web?.loadUrl(PAGE) }
        } catch (_: Exception) {
            end()
            post { drawings.cannot(id, face.n) }
        }
    }

    private inner class Hears : Heard {
        override fun finished() {
            if (face.isMaker) return isMade()
            // One that is only being got ready beside the screen never has a first picture.
            if (!getGlobalVisibleRect(Rect())) return drew()
            web?.postVisualStateCallback(0, object : WebView.VisualStateCallback() { override fun onComplete(requestId: Long) = drew() })
        }
        override fun gone() = drawings.gone(id, face.n)
        override fun unresponsive() = drawings.unresponsive(id, face.n)
    }

    private fun drew() {
        if (face.hasScripts) isThereRoom().also { postDelayed(::isThereRoom, 2 * ASK_MS) }
        drawings.drew(id, face.n)
    }

    private fun isThereRoom() { web?.evaluateJavascript(ROOM) { goesOn = it == "true" } }

    private fun isMade() {
        web?.evaluateJavascript(MADE) { said ->
            if (web == null) return@evaluateJavascript
            val all = try { JSONObject(said.orEmpty()) } catch (_: JSONException) { JSONObject() }
            when (all.optString("state")) {
                "made" -> drawings.made(id, face.n, if (all.isNull("svg")) null else all.getString("svg"))
                "wrong", "large" -> drawings.made(id, face.n, null, all.optString("state") == "large")
                else -> postDelayed(::isMade, ASK_MS)
            }
        }
    }

    override fun ask(answered: () -> Unit) { web?.evaluateJavascript("1") { answered() } }
    override fun kill(): Boolean = web?.webViewRenderProcess?.terminate() == true

    override fun end() {
        val old = web ?: return
        web = null
        removeAllViews()
        old.destroy()
    }

    // In the chat a finger moves the chat, unless the page itself goes on below. What the page's view wishes doesn't count.

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean = !isOpen && !face.hasScripts

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN && (goesOn || isOpen)) parent?.requestDisallowInterceptTouchEvent(true)
        if (event.actionMasked == MotionEvent.ACTION_UP && face.hasScripts && !face.isMaker) isThereRoom()
        return super.dispatchTouchEvent(event)
    }

    override fun requestDisallowInterceptTouchEvent(disallow: Boolean) = Unit
}

/** What the walled view says, on the main thread. */
private interface Heard {
    fun finished()
    fun gone()
    fun unresponsive()
}

@SuppressLint("ViewConstructor", "SetJavaScriptEnabled")
private class Walled(context: Context, face: Face.Draws, isOpen: Boolean, private val heard: Heard) : WebView(context) {
    init {
        nothingElse()
        settings.run {
            // Only for what runs in the frame inside; a drawing has none.
            javaScriptEnabled = face.hasScripts
            blockNetworkLoads = true
            allowFileAccess = false
            allowContentAccess = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            domStorageEnabled = false
            setGeolocationEnabled(false)
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // It would ask a server of Google about each address.
            safeBrowsingEnabled = false
            setSupportZoom(isOpen)
            builtInZoomControls = isOpen
            displayZoomControls = false
            // The letters of a diagram are measured before it is a picture.
            if (face.isMaker || !face.hasScripts) textZoom = 100
        }
        setBackgroundColor(Color.parseColor(face.ground))
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        isSaveEnabled = false
        isHapticFeedbackEnabled = false
        isFocusable = isOpen
        isFocusableInTouchMode = false
        overScrollMode = View.OVER_SCROLL_NEVER
        setOnLongClickListener { true }
        setDownloadListener { _, _, _, _, _ -> }
        webChromeClient = Silent()
        webViewClient = Walls(face.page, heard)
        setWebViewRenderProcessClient(context.mainExecutor, object : WebViewRenderProcessClient() {
            override fun onRenderProcessUnresponsive(view: WebView, renderer: WebViewRenderProcess?) = heard.unresponsive()
            override fun onRenderProcessResponsive(view: WebView, renderer: WebViewRenderProcess?) = Unit
        })
    }

    // No keyboard, no marks to copy by, no menu of other apps.
    override fun onCheckIsTextEditor() = false
    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? = null
    override fun startActionMode(callback: ActionMode.Callback?): ActionMode? = null
    override fun startActionMode(callback: ActionMode.Callback?, type: Int): ActionMode? = null
    override fun performLongClick() = true

    private companion object {
        /** For every view of this app, once. */
        fun nothingElse() {
            CookieManager.getInstance().setAcceptCookie(false)
            ServiceWorkerController.getInstance().run {
                serviceWorkerWebSettings.blockNetworkLoads = true
                serviceWorkerWebSettings.allowFileAccess = false
                serviceWorkerWebSettings.allowContentAccess = false
                setServiceWorkerClient(object : ServiceWorkerClient() { override fun shouldInterceptRequest(request: WebResourceRequest) = nothing() })
            }
        }
    }
}

private fun nothing() = WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", mapOf("Cache-Control" to "no-store"), ByteArray(0).inputStream())

/** Answers once, with the page itself, and refuses whatever else is asked for or gone to. */
private class Walls(private val page: Served, private val heard: Heard) : WebViewClient() {
    private val isGiven = AtomicBoolean()
    private var isFinished = false

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
        if (request.url != Uri.parse(PAGE) || !request.isForMainFrame || !isGiven.compareAndSet(false, true)) nothing()
        else WebResourceResponse("text/html", "utf-8", 200, "OK", page.head, page.body.toByteArray().inputStream())

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

    override fun onPageFinished(view: WebView, url: String?) {
        if (isFinished) return
        isFinished = true
        heard.finished()
    }

    /** True: the app goes on without it. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        heard.gone()
        return true
    }
}
