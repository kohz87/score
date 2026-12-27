package app.score.companion.files

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.util.Size
import app.score.companion.model.NoPicture
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.ByteBuffer

/** Large enough to read a page of text on it, and small enough for Score (8 MB) and for what the models are known to take (7.5 MB). */
private const val LONGEST_SIDE = 3_000
private const val LARGEST = 7_000_000 - 1
private const val ON_SCREEN = 1_600
private const val MOST_DOTS = 200L * 1000 * 1000

/** `size` made smaller so that no side is longer than `side`; never larger. */
fun fitting(size: Size, side: Int): Size {
    val longest = maxOf(size.width, size.height)
    if (longest <= side) return size
    return Size(maxOf(1, (size.width.toLong() * side / longest).toInt()), maxOf(1, (size.height.toLong() * side / longest).toInt()))
}

/** Reads a picture, turned the way it was taken. Throws IOException for what is none, or is absurdly large. */
fun pictureOf(source: ImageDecoder.Source, side: Int): Bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
    if (info.size.width.toLong() * info.size.height > MOST_DOTS) throw IOException("Too many dots")
    val size = fitting(info.size, side)
    decoder.setTargetSize(size.width, size.height)
    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
}

/**
 * The picture painted anew: only its dots go into the new file. Where and when it was taken, with which phone, and whatever else a
 * camera or another app had written beside them, stays behind.
 */
fun cleaned(source: ImageDecoder.Source): Pair<ByteArray, String> {
    val picture = try {
        pictureOf(source, LONGEST_SIDE)
    } catch (_: IOException) {
        throw NoPicture()
    } catch (_: IllegalArgumentException) {
        throw NoPicture()
    }
    return painted(picture).also { picture.recycle() }
}

/** One that came from Score, for the screen. Null: this phone can't show it. */
fun shownPicture(bytes: ByteArray): Bitmap? = try {
    pictureOf(ImageDecoder.createSource(ByteBuffer.wrap(bytes)), ON_SCREEN)
} catch (_: IOException) {
    null
} catch (_: IllegalArgumentException) {
    null
}

private val PNG = byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(), 13, 10, 26, 10)
private const val WIDEST_SCREEN = 4_096

/** The picture of an agent's screen: a PNG and nothing else, and its size is looked at before anything is unpacked. Null: it isn't one. */
fun screenPicture(bytes: ByteArray): Bitmap? {
    if (bytes.size < 24 || !PNG.indices.all { bytes[it] == PNG[it] }) return null
    val (width, height) = ByteBuffer.wrap(bytes, 16, 8).run { getInt() to getInt() }
    return if (width in 1..WIDEST_SCREEN && height in 1..WIDEST_SCREEN) shownPicture(bytes) else null
}

/** Its bytes and the end of its name. */
fun painted(picture: Bitmap): Pair<ByteArray, String> {
    // Drawings and pictures of a screen stay sharp, unless they become too large that way.
    if (picture.hasAlpha()) written(picture, Bitmap.CompressFormat.PNG, 100).let { if (it.size <= LARGEST) return it to "png" }
    for (quality in listOf(88, 75, 50)) written(picture, Bitmap.CompressFormat.JPEG, quality).let { if (it.size <= LARGEST) return it to "jpg" }
    throw NoPicture()
}

private fun written(picture: Bitmap, format: Bitmap.CompressFormat, quality: Int): ByteArray =
    ByteArrayOutputStream().also { if (!picture.compress(format, quality, it)) throw NoPicture() }.toByteArray()
