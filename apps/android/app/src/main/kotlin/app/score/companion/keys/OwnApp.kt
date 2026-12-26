package app.score.companion.keys

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import java.io.File
import java.io.IOException

/**
 * Whether this file is this very app, newer, and signed by whoever signed the one that runs. Android reads it, and only from the disk, so it lies
 * there for that moment. What Android can't say counts as no. The installer checks the signature once more.
 */
fun Context.isOwnApp(file: ByteArray, build: Int): Boolean {
    val there = File(noBackupFilesDir, "newer.apk")
    return try {
        there.outputStream().use { it.write(file) }
        val new = packageManager.getPackageArchiveInfo(there.path, PackageManager.GET_SIGNING_CERTIFICATES) ?: return false
        isNext(packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES), new, build)
    } catch (_: IOException) {
        false
    } catch (_: PackageManager.NameNotFoundException) {
        false
    } catch (_: RuntimeException) {
        false
    } finally {
        there.delete()
    }
}

internal fun isNext(own: PackageInfo, new: PackageInfo, build: Int): Boolean =
    new.packageName == own.packageName && new.longVersionCode == build.toLong() && new.longVersionCode > own.longVersionCode &&
        signersOf(own).let { it.isNotEmpty() && it == signersOf(new) }

private fun signersOf(app: PackageInfo): Set<String> = app.signingInfo?.apkContentsSigners.orEmpty().mapTo(HashSet()) { it.toCharsString() }
