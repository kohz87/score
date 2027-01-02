package app.score.companion.drawn

import android.content.Context
import android.net.Uri
import android.os.Message
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import java.io.File

/** Everything a page could ask the person or the phone for: no. */
internal class Silent : WebChromeClient() {
    override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult) = no(result)
    override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult) = no(result)
    override fun onJsBeforeUnload(view: WebView?, url: String?, message: String?, result: JsResult) = no(result)
    override fun onJsPrompt(view: WebView?, url: String?, message: String?, defaultValue: String?, result: JsPromptResult) = no(result)
    private fun no(result: JsResult): Boolean {
        result.cancel()
        return true
    }

    override fun onPermissionRequest(request: PermissionRequest) = request.deny()
    override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback) = callback.invoke(origin, false, false)
    override fun onShowFileChooser(view: WebView?, callback: ValueCallback<Array<Uri>>, params: FileChooserParams?): Boolean {
        callback.onReceiveValue(null)
        return true
    }
    override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?) = false
    override fun onShowCustomView(view: View?, callback: CustomViewCallback) = callback.onCustomViewHidden()

    /** True: it doesn't stand in the phone's log either. */
    override fun onConsoleMessage(message: ConsoleMessage?) = true
}

/** What Android's WebView made for itself. Nothing of a page is in it, and it goes all the same: when the app starts, before the first page, and when it is unlinked. */
fun wipeDrawn(context: Context) {
    File(context.dataDir, "app_webview").deleteRecursively()
    File(context.dataDir, "cache/WebView").deleteRecursively()
    // Its version, and on which day something was drawn.
    for (name in listOf("WebViewChromiumPrefs", "AwOriginVisitLoggerPrefs")) File(context.dataDir, "shared_prefs/$name.xml").delete()
}
