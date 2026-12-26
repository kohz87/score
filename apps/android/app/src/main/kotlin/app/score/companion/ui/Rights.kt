package app.score.companion.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.net.toUri
import app.score.companion.core.words.addressOf

private fun Context.may(right: String) = checkSelfPermission(right) == PackageManager.PERMISSION_GRANTED

val Context.mayShowNotifications: Boolean get() = getSystemService(NotificationManager::class.java).areNotificationsEnabled()

/** The one right for being told, which Android asks for from version 13 on. */
@SuppressLint("InlinedApi") // Only a name; it is asked for from Android 13 on.
const val NOTIFICATIONS = Manifest.permission.POST_NOTIFICATIONS

/** The two rights that this app asks for, each when it is first needed. */
val Context.mayUseCamera: Boolean get() = may(Manifest.permission.CAMERA)
val Context.mayUseMicrophone: Boolean get() = may(Manifest.permission.RECORD_AUDIO)

/** After a no Android doesn't ask again: the phone's own page about this app is the way back. */
fun Context.openAppSettings() =
    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

fun Context.openNotificationSettings() = startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))

/** The phone's own list of apps that it saves battery with. The person takes Score out of it, or not; the app asks for no right to do it. */
fun Context.openBatterySettings() = try {
    startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
} catch (_: ActivityNotFoundException) {
    openAppSettings()
}

/** Gives a web address to the phone's browser. False: it is none, or there is no browser. Nothing else can be opened from a message. */
fun Context.browse(address: String): Boolean {
    val url = addressOf(address) ?: return false
    return try {
        startActivity(Intent(Intent.ACTION_VIEW, url.toString().toUri()).addCategory(Intent.CATEGORY_BROWSABLE))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}
