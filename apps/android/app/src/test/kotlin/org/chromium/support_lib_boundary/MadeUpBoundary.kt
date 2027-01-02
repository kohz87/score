package org.chromium.support_lib_boundary

import java.lang.reflect.InvocationHandler
import java.util.concurrent.Executor

// The names and shapes that every WebView has for androidx.webkit, as far as the app uses them (`Nowhere`).

interface WebViewProviderFactoryBoundaryInterface {
    fun getProxyController(): InvocationHandler
}

interface ProxyControllerBoundaryInterface {
    fun setProxyOverride(rules: Array<Array<String>>, bypass: Array<String>, listener: Runnable, executor: Executor)
}
