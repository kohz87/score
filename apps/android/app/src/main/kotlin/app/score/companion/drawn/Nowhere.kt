package app.score.companion.drawn

import android.webkit.WebView
import java.lang.reflect.InvocationHandler
import java.util.concurrent.Executor

/**
 * Leads every connection of Android's WebView to a place on this phone where nothing can listen. The walls around a page bind the page; the WebView
 * itself may ask for something too, and then none of them is asked: for a page with fields to fill in it asked a server of Google about them.
 *
 * It is what `ProxyController.setProxyOverride` of androidx.webkit does, by the same door in the WebView, without the rest of that library. The app's
 * own line to Score never takes a proxy (`PinnedTls`). Without this door nothing is drawn.
 */
internal object Nowhere {
    /** Port 1 is for the system alone: no other app can wait there. */
    private const val NOBODY = "http://127.0.0.1:1"
    private const val GLUE = "org.chromium.support_lib_glue.SupportLibReflectionUtil"
    private const val BOUNDARY = "org.chromium.support_lib_boundary"
    private var isClosed = false

    /** `then`: once every way out is closed. Throws when this WebView can't do that. On the main thread, and after the first WebView was made. */
    fun lead(main: Executor, then: () -> Unit) {
        if (isClosed) return then()
        val loader = WebView.getWebViewClassLoader()
        val factory = Class.forName(GLUE, true, loader).getMethod("createWebViewProviderFactory").invoke(null) as InvocationHandler
        val give = Class.forName("$BOUNDARY.WebViewProviderFactoryBoundaryInterface", true, loader).getMethod("getProxyController")
        val controller = factory.call(give) as InvocationHandler
        val set = Class.forName("$BOUNDARY.ProxyControllerBoundaryInterface", true, loader)
            .getMethod("setProxyOverride", Array<Array<String>>::class.java, Array<String>::class.java, Runnable::class.java, Executor::class.java)
        // Without the last rule the phone's own addresses would be left out.
        controller.call(set, arrayOf(arrayOf("*", NOBODY)), arrayOf("<-loopback>"), Runnable { isClosed = true; then() }, main)
    }

    @androidx.annotation.VisibleForTesting
    fun openAgain() { isClosed = false }

    private fun InvocationHandler.call(method: java.lang.reflect.Method, vararg with: Any): Any? = invoke(this, method, with)
}
