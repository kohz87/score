package app.score.companion

import android.app.Activity
import android.content.ContextWrapper
import android.net.Uri
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.ComponentActivity
import app.score.companion.core.drawn.Inks
import app.score.companion.core.words.Drawn
import app.score.companion.core.words.DrawnKind
import app.score.companion.drawn.DrawnView
import app.score.companion.drawn.Nowhere
import app.score.companion.drawn.wipeDrawn
import app.score.companion.model.Drawings
import app.score.companion.model.Face
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.chromium.support_lib_glue.SupportLibReflectionUtil
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Android's own walls around a page. What the page tries behind them, only an emulator or a phone shows (apps/android/HANDS-ON.md). */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, shadows = [MadeUpWorkers::class, MadeUpWeb::class])
class DrawnViewTest {
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    private val drawings = Drawings(CoroutineScope(Dispatchers.Main), Dispatchers.Main) { "void 0" }
    private val inks = Inks(true, "#1c2027")
    private val made = mutableListOf<DrawnView>()

    private fun view(id: String, kind: DrawnKind, text: String, isOpen: Boolean = false): WebView? {
        drawings.enter(id, Drawn(kind, "T", text), inks)
        shadowOf(Looper.getMainLooper()).idle()
        val view = DrawnView(activity, id, drawings.face(id) as Face.Draws, isOpen, drawings).also { made += it }
        activity.setContentView(view)
        shadowOf(Looper.getMainLooper()).idle()
        return view.getChildAt(0) as? WebView
    }
    private fun drawn(id: String) = drawings.drew(id, (drawings.face(id) as Face.Draws).n)

    private class Wish(private val address: String, private val isMain: Boolean = true) : WebResourceRequest {
        override fun getUrl(): Uri = Uri.parse(address)
        override fun isForMainFrame() = isMain
        override fun isRedirect() = false
        override fun hasGesture() = true
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    @Test
    fun `no network, no files, no storage, no bridge, and scripts only where a page needs them`() {
        val page = view("page", DrawnKind.PAGE, "<html>")!!.also { drawn("page") }
        val svg = view("svg", DrawnKind.DRAWING, "<svg/>")!!.also { drawn("svg") }
        val maker = view("diagram", DrawnKind.DIAGRAM, "pie")!!
        for (web in listOf(page, svg, maker)) web.settings.run {
            assertTrue(blockNetworkLoads)
            assertFalse(allowFileAccess || allowContentAccess || domStorageEnabled || safeBrowsingEnabled || javaScriptCanOpenWindowsAutomatically || supportMultipleWindows())
            assertEquals(WebSettings.LOAD_NO_CACHE, cacheMode)
            assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, mixedContentMode)
            assertTrue(mediaPlaybackRequiresUserGesture)
            assertEquals(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS, web.importantForAutofill)
            assertFalse(web.onCheckIsTextEditor() || web.isFocusable || web.isSaveEnabled || supportZoom())
            assertNull(web.onCreateInputConnection(EditorInfo()))
            assertNull(web.startActionMode(null))
            assertTrue(web.performLongClick())
            assertNull(shadowOf(web).getJavascriptInterface("android"))
        }
        assertTrue(MadeUpWorkers.blocks)
        assertEquals(403, MadeUpWorkers.client!!.shouldInterceptRequest(Wish("https://example.org/"))!!.statusCode)
        assertFalse(CookieManager.getInstance().acceptCookie())
        assertEquals(listOf(true, false, true), listOf(page, svg, maker).map { it.settings.javaScriptEnabled })
        drawings.leave("diagram")
        assertTrue(view("open", DrawnKind.PAGE, "<html>", isOpen = true)!!.settings.run { supportZoom() && builtInZoomControls && !displayZoomControls })
    }

    /** A button that its own press turns into a field for a day, a list of words, a colour: Android opens a window for each, and can't without a screen. */
    @Test
    fun `the view of a page knows no screen on which a window could open`() {
        for ((kind, text) in listOf(DrawnKind.PAGE to "<html>", DrawnKind.DRAWING to "<svg/>", DrawnKind.DIAGRAM to "pie")) {
            val web = view("${kind}", kind, text)!!
            val all = generateSequence(web.context) { (it as? ContextWrapper)?.baseContext }.toList()
            assertTrue(activity.applicationContext in all && all.none { it is Activity })
            if (kind != DrawnKind.DIAGRAM) drawn("${kind}")
        }
    }

    /** A page asks for it with `prefers-color-scheme`, and Android's part answers by the theme. Its size of letters comes the same way. */
    @Test
    fun `a page learns whether the phone is dark, and how large its letters are`() {
        fun isLight(web: WebView) = TypedValue().also { web.context.theme.resolveAttribute(android.R.attr.isLightTheme, it, true) }.data != 0
        RuntimeEnvironment.setQualifiers("+night")
        assertFalse(isLight(view("night", DrawnKind.PAGE, "<html>")!!.also { drawn("night") }))
        RuntimeEnvironment.setQualifiers("+notnight")
        RuntimeEnvironment.setFontScale(1.5f)
        val day = view("day", DrawnKind.PAGE, "<html>")!!
        assertTrue(isLight(day))
        assertEquals(1.5f, day.context.resources.configuration.fontScale)
    }

    /** NEW P-1: a page with two fields made the WebView itself ask content-autofill.googleapis.com, past every wall around the page. */
    @Test
    fun `no page is loaded before all that the WebView may send leads nowhere, and without that nothing is drawn`() {
        Nowhere.openAgain()
        SupportLibReflectionUtil.led.clear()
        SupportLibReflectionUtil.later = mutableListOf()
        val web = view("page", DrawnKind.PAGE, "<html><input><input>")!!
        assertEquals(listOf("* http://127.0.0.1:1 | <-loopback>"), SupportLibReflectionUtil.led)
        assertNull(shadowOf(web).lastLoadedUrl)
        SupportLibReflectionUtil.later!!.single().run()
        assertEquals("https://drawn.invalid/", shadowOf(web).lastLoadedUrl)
        SupportLibReflectionUtil.later = null

        Nowhere.openAgain()
        SupportLibReflectionUtil.isMissing = true
        drawn("page")
        val other = view("other", DrawnKind.DRAWING, "<svg/>")
        SupportLibReflectionUtil.isMissing = false
        assertNull(other)
        assertEquals("This phone can’t draw it, so here is its code.", (drawings.face("other") as Face.Fails).sentence)
    }

    /** The walls of Android stand between two processes. */
    @Test
    fun `where a page would run in the app's own process, nothing is drawn`() {
        MadeUpWeb.isAlone = false
        try {
            for (kind in listOf(DrawnKind.PAGE to "<html>", DrawnKind.DRAWING to "<svg/>", DrawnKind.DIAGRAM to "pie")) {
                assertNull(view("${kind.first}", kind.first, kind.second))
                assertEquals("This phone can’t draw it, so here is its code.", (drawings.face("${kind.first}") as Face.Fails).sentence)
            }
        } finally {
            MadeUpWeb.isAlone = true
        }
    }

    @Test
    fun `it gets its page once, and everything else is refused`() {
        val web = view("page", DrawnKind.PAGE, "<html><p>mine")!!
        val own = checkNotNull(shadowOf(web).lastLoadedUrl)
        assertEquals("drawn.invalid", Uri.parse(own).host)
        val client = web.webViewClient
        fun answer(address: String, isMain: Boolean = true) = client.shouldInterceptRequest(web, Wish(address, isMain))!!
        assertEquals(403, answer(own, isMain = false).statusCode)
        assertEquals(403, answer("https://example.org/").statusCode)
        val page = answer(own)
        assertEquals(200, page.statusCode)
        assertTrue("sandbox allow-scripts" in page.responseHeaders.getValue("Content-Security-Policy"))
        val body = page.data.readBytes().decodeToString()
        assertTrue("<p>mine" in body.substringAfter("srcdoc=") && "<p>mine" !in body.substringBefore("srcdoc="))
        for (address in listOf(own, "http://10.0.2.2/", "ws://a/", "file:///etc/hosts", "content://a/b", "https://drawn.invalid/favicon.ico", "https://fonts.googleapis.com/css2?family=Inter")) answer(address).let {
            assertEquals(address, 403, it.statusCode)
            assertEquals(0, it.data.readBytes().size)
        }
        for (address in listOf(own, "https://example.org/", "intent://a#Intent;end", "tel:1", "javascript:1")) assertTrue(client.shouldOverrideUrlLoading(web, Wish(address)))
    }

    @Test
    fun `when its process is gone the app goes on, and the view is taken away`() {
        val web = view("page", DrawnKind.PAGE, "<html>")!!
        @Suppress("DEPRECATION")
        val gone = object : RenderProcessGoneDetail() {
            override fun didCrash() = true
            override fun rendererPriorityAtExit() = 0
        }
        assertTrue(web.webViewClient.onRenderProcessGone(web, gone))
        assertEquals(0, made.single().childCount)
        assertTrue(shadowOf(web).wasDestroyCalled())
        assertEquals("This page was stopped, so here is its code.", (drawings.face("page") as Face.Fails).sentence)
    }

    @Test
    fun `a finger on a drawing is the chat's, and what a page wishes about fingers doesn't count`() {
        view("svg", DrawnKind.DRAWING, "<svg/>")
        val down = MotionEvent.obtain(SystemClock.uptimeMillis(), SystemClock.uptimeMillis(), MotionEvent.ACTION_DOWN, 5f, 5f, 0)
        assertFalse(made.single().dispatchTouchEvent(down))
        var wished = 0
        val around = object : android.widget.FrameLayout(activity) { override fun requestDisallowInterceptTouchEvent(disallow: Boolean) { wished += 1 } }
        (made.single().parent as ViewGroup).removeView(made.single())
        around.addView(made.single())
        made.single().getChildAt(0).parent.requestDisallowInterceptTouchEvent(true)
        assertEquals(0, wished)
    }

    @Test
    fun `what Android made for itself goes, and nothing else of the app`() {
        val own = File(activity.dataDir, "app_webview/Default").apply { mkdirs() }
        val cache = File(activity.applicationInfo.dataDir, "cache/WebView/x").apply { mkdirs() }
        val link = File(activity.noBackupFilesDir, "link").apply { writeText("x") }
        File(own, "Cookies").writeText("x")
        val days = File(activity.dataDir, "shared_prefs/AwOriginVisitLoggerPrefs.xml").apply { parentFile!!.mkdirs(); writeText("<map/>") }
        wipeDrawn(activity)
        assertFalse(own.parentFile!!.exists() || cache.parentFile!!.exists() || days.exists())
        assertTrue(link.exists())
    }
}
