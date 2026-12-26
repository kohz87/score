package app.score.companion.core

import app.score.companion.core.link.QrCode
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QrCodeTest {
    private val text = """{"v":1,"key":"${"k".repeat(43)}","secret":"${"s".repeat(43)}","link":["192.168.1.20:40123"],"home":["192.168.1.20:8797"],"outside":"home.example.org:41000"}"""

    /** A picture as the camera gives it: brightness, with some bytes at the end of each row that mean nothing. */
    private fun picture(size: Int, dark: Int, light: Int, padding: Int): Pair<ByteArray, Int> {
        val code = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size)
        val stride = size + padding
        return ByteArray(stride * size) { at ->
            val x = at % stride
            (if (x < size && code[x, at / stride]) dark else light).toByte()
        } to stride
    }

    @Test
    fun `the code of Score's page, dark on light, light on dark, and dim`() {
        for ((dark, light) in listOf(0 to 255, 235 to 20, 60 to 130)) {
            val (bytes, stride) = picture(480, dark, light, 32)
            assertEquals(text, QrCode().find(bytes, stride, 480, 480))
            // The last row of a real camera ends where its picture does.
            assertEquals(text, QrCode().find(bytes.copyOf(bytes.size - 32), stride, 480, 480))
        }
    }

    @Test
    fun `whatever the camera sees, nothing is thrown`() = forAll(60) { random ->
        val (width, height) = 1 + random.nextInt(200) to 1 + random.nextInt(200)
        assertNull(QrCode().find(random.nextBytes(width * height), width, width, height))
        assertNull(QrCode().find(ByteArray(3), width, width, height + 3))
    }
}
