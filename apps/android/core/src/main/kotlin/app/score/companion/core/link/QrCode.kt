package app.score.companion.core.link

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

/** Reads a QR code out of the brightness of one picture, on the phone, without anybody's service. */
class QrCode {
    private val reader = QRCodeReader()

    /** `bytes`: one byte a dot, `rowStride` of them a row. Null: no code in it. Called for many pictures a second. */
    fun find(bytes: ByteArray, rowStride: Int, width: Int, height: Int): String? {
        if (width < 1 || height < 1 || rowStride < width || bytes.size < rowStride * (height - 1) + width) return null
        // The last row may be shorter than the others.
        val whole = if (bytes.size >= rowStride * height) bytes else bytes.copyOf(rowStride * height)
        val source = PlanarYUVLuminanceSource(whole, rowStride, height, 0, 0, width, height, false)
        // Score's page shows dark on light; a dark theme or an inverted screen may turn it round.
        return read(source) ?: read(source.invert())
    }

    private fun read(source: LuminanceSource): String? = try {
        reader.decode(BinaryBitmap(HybridBinarizer(source)), HINTS).text
    } catch (_: ReaderException) {
        null
    } catch (_: IndexOutOfBoundsException) {
        // ZXing on some broken codes.
        null
    } finally {
        reader.reset()
    }

    private companion object {
        val HINTS = mapOf(DecodeHintType.TRY_HARDER to true, DecodeHintType.CHARACTER_SET to "UTF-8")
    }
}
