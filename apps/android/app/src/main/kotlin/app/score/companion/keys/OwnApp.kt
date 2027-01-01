package app.score.companion.keys

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import app.score.companion.model.Looked
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * Both are needed. Android 10 and 13 look at who signed a file only when the old one is asked for, and say it in the new place only when the
 * new one is. What is compared is what the new one says: the old one may name a key that the signer has given up.
 */
@Suppress("DEPRECATION")
private const val SIGNERS = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES

/**
 * Whether this file is this very app, newer, and signed by whoever signed the one that runs. Android reads it, and only from the disk, so it lies
 * there for that moment. What Android can't say counts as no. The installer checks the signature once more.
 */
@SuppressLint("PackageManagerGetSignatures") // Of several signers all must be the same, see `lookedAt`.
fun Context.looksAt(file: ByteArray, build: Int, read: (String, Int) -> PackageInfo? = packageManager::getPackageArchiveInfo): Looked {
    val there = File(noBackupFilesDir, "newer.apk")
    return try {
        there.outputStream().use { it.write(file) }
        val new = read(there.path, SIGNERS) ?: return Looked.Strange
        lookedAt(packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES), new, build)
    } catch (_: IOException) {
        Looked.Strange
    } catch (_: PackageManager.NameNotFoundException) {
        Looked.Strange
    } catch (_: RuntimeException) {
        Looked.Strange
    } finally {
        there.delete()
    }
}

internal fun lookedAt(own: PackageInfo, new: PackageInfo, build: Int): Looked = when {
    new.packageName != own.packageName || signersOf(own).let { it.isEmpty() || it != signersOf(new) } -> Looked.Strange
    new.longVersionCode != build.toLong() || new.longVersionCode <= own.longVersionCode -> Looked.Numbered(new.longVersionCode)
    else -> Looked.Own
}

/** All that sign the file now. Not a key that one of them had before: whoever still has that one could sign with it. */
private fun signersOf(app: PackageInfo): Set<String> = app.signingInfo?.apkContentsSigners.orEmpty().mapTo(HashSet()) { it.toCharsString() }

/** Who signed the app that runs, for Score (`AppBuild.signer`). Null: several did, or Android doesn't say. */
fun Context.ownSigner(): String? = try {
    signerOf(packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES))
} catch (_: PackageManager.NameNotFoundException) {
    null
}

internal fun signerOf(app: PackageInfo): String? = app.signingInfo?.apkContentsSigners?.singleOrNull()?.let { one ->
    MessageDigest.getInstance("SHA-256").digest(one.toByteArray()).joinToString("") { "%02x".format(it) }
}
