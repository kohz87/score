package org.chromium.support_lib_glue

import java.lang.reflect.InvocationHandler
import java.util.concurrent.Executor

/** In place of the WebView's own, which Robolectric doesn't have. It keeps where connections are led. */
object SupportLibReflectionUtil {
    val led = mutableListOf<String>()
    var isMissing = false
    /** What waits for it, when it takes its time. */
    var later: MutableList<Runnable>? = null

    @JvmStatic
    fun createWebViewProviderFactory(): InvocationHandler = InvocationHandler { _, give, _ ->
        check(give.name == "getProxyController")
        if (isMissing) throw UnsupportedOperationException()
        InvocationHandler { _, set, with ->
            check(set.name == "setProxyOverride")
            led += (with[0] as Array<*>).joinToString { (it as Array<*>).joinToString(" ") } + " | " + (with[1] as Array<*>).joinToString()
            val waiting = later
            if (waiting == null) (with[3] as Executor).execute(with[2] as Runnable) else waiting += with[2] as Runnable
            null
        }
    }
}
