package app.score.companion.told

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.score.companion.CompanionApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Ten seconds of life for something short, asked for by Android. */
private fun BroadcastReceiver.shortly(go: suspend () -> Unit) {
    val pending = goAsync()
    CoroutineScope(Dispatchers.IO).launch { try { go() } finally { pending.finish() } }
}

/** The phone started, the app is a new one, or it is time to look whether the connection still lives. */
class Starts : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val telling = (context.applicationContext as CompanionApp).telling
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> shortly { telling.started() }
            CHECK -> {
                telling.check()
                if (telling.isStaying) StayService.planCheck(context)
            }
        }
    }

    companion object { const val CHECK = "app.score.companion.CHECK" }
}

/** "Refuse", or an answer that Score offered. */
class PressedButton : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val carried = AndroidShade.read(intent) ?: return
        shortly { (context.applicationContext as CompanionApp).telling.press(carried) }
    }
}
