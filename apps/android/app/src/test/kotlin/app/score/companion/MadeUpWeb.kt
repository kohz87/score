package app.score.companion

import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.ServiceWorkerWebSettings
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewRenderProcess
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowWebView

/** Robolectric's own never says that a first picture stands, and has no package of a WebView behind it. */
@Implements(WebView::class)
class MadeUpWeb : ShadowWebView() {
    @Implementation
    fun postVisualStateCallback(requestId: Long, callback: WebView.VisualStateCallback) = callback.onComplete(requestId)

    /** As on every phone that gives a page a process of its own. */
    @Implementation
    fun getWebViewRenderProcess(): WebViewRenderProcess? = if (isAlone) object : WebViewRenderProcess() { override fun terminate() = true } else null

    companion object {
        var isAlone = true

        @JvmStatic
        @Implementation
        fun getWebViewClassLoader(): ClassLoader = MadeUpWeb::class.java.classLoader!!
    }
}

/** Robolectric has no service workers; this keeps what the app asks of them. */
@Implements(ServiceWorkerController::class)
class MadeUpWorkers {
    companion object {
        var blocks = false
        var client: ServiceWorkerClient? = null
        private val settings = object : ServiceWorkerWebSettings() {
            override fun setCacheMode(mode: Int) = Unit
            override fun getCacheMode() = WebSettings.LOAD_NO_CACHE
            override fun setAllowContentAccess(allow: Boolean) = check(!allow)
            override fun getAllowContentAccess() = false
            override fun setAllowFileAccess(allow: Boolean) = check(!allow)
            override fun getAllowFileAccess() = false
            override fun setBlockNetworkLoads(flag: Boolean) { blocks = flag }
            override fun getBlockNetworkLoads() = blocks
        }

        @Suppress("DEPRECATION")
        @JvmStatic
        @Implementation
        fun getInstance(): ServiceWorkerController = object : ServiceWorkerController() {
            override fun getServiceWorkerWebSettings() = settings
            override fun setServiceWorkerClient(mine: ServiceWorkerClient?) { client = mine }
        }
    }
}
