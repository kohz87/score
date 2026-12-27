package app.score.companion

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Size
import app.score.companion.files.cleaned
import app.score.companion.files.file
import app.score.companion.files.firstOf
import app.score.companion.files.fitting
import app.score.companion.files.nameOf
import app.score.companion.files.painted
import app.score.companion.files.photo
import app.score.companion.files.pictureOf
import app.score.companion.files.shownPicture
import app.score.companion.model.NoPicture
import java.io.ByteArrayOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.util.zip.CRC32
import kotlin.random.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What leaves the phone with a picture, and what doesn't. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class PicturesTest {
    private val resolver = RuntimeEnvironment.getApplication().contentResolver
    private fun bytesOf(picture: Bitmap, format: Bitmap.CompressFormat) = ByteArrayOutputStream().also { picture.compress(format, 90, it) }.toByteArray()
    private fun picture(width: Int = 120, height: Int = 80) = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { it.eraseColor(0xFF336699.toInt()) }
    private fun holds(bytes: ByteArray, words: String) = words in bytes.toString(Charsets.ISO_8859_1)

    private fun word(n: Int) = byteArrayOf((n shr 8).toByte(), n.toByte())
    private fun long(n: Int) = word(n ushr 16) + word(n and 0xffff)

    /** A photo as a camera writes it: turned, with its maker, and the place 52° 30' north. */
    private fun photo(turned: Int = 6): ByteArray {
        val maker = "SECRETCAMERA\u0000".toByteArray()
        fun entry(tag: Int, type: Int, count: Int, value: ByteArray) = word(tag) + word(type) + long(count) + value
        // Header 8, the first list 2 + 3 * 12 + 4 = 42, then the maker, then the place.
        val gpsAt = 50 + maker.size + 1
        val first = word(3) + entry(0x010f, 2, maker.size, long(50)) + entry(0x0112, 3, 1, word(turned) + word(0)) + entry(0x8825, 4, 1, long(gpsAt)) + long(0)
        val gps = word(2) + entry(1, 2, 2, "N\u0000\u0000\u0000".toByteArray()) + entry(2, 5, 3, long(gpsAt + 30)) + long(0) +
            long(52) + long(1) + long(30) + long(1) + long(0) + long(1)
        val exif = "Exif\u0000\u0000".toByteArray() + "MM".toByteArray() + word(42) + long(8) + first + maker + ByteArray(1) + gps
        val plain = bytesOf(picture(), Bitmap.CompressFormat.JPEG)
        val note = "SECRETNOTE".toByteArray()
        return plain.copyOf(2) + byteArrayOf(-1, 0xe1.toByte()) + word(exif.size + 2) + exif + byteArrayOf(-1, 0xfe.toByte()) + word(note.size + 2) + note + plain.drop(2)
    }

    private val at = Uri.parse("content://photos/IMG_20261225_184000.jpg")
    private fun there(bytes: ByteArray) = shadowOf(resolver).registerInputStreamSupplier(at) { bytes.inputStream() }

    @Test
    fun `a photo leaves its place, its camera and every note behind, and stands upright`() {
        val before = photo()
        assertTrue(holds(before, "Exif") && holds(before, "SECRETCAMERA") && holds(before, "SECRETNOTE"))
        val (after, end) = cleaned(ImageDecoder.createSource(ByteBuffer.wrap(before)))
        for (word in listOf("Exif", "SECRET", "MM\u0000*", "http://ns.adobe.com")) assertFalse(word, holds(after, word))
        assertEquals("jpg", end)
        val seen = BitmapFactory.decodeByteArray(after, 0, after.size)
        assertEquals(80 to 120, seen.width to seen.height)
    }

    @Test
    fun `the same when it is picked as a file, whatever it is called, and its name goes too`() {
        there(photo())
        for (picked in listOf(resolver.file(at), resolver.photo(at, 3))) picked.open().run {
            assertTrue(isPicture)
            assertFalse(holds(from.readBytes(), "SECRET"))
        }
        assertEquals("Photo 3.jpg", resolver.photo(at, 3).open().name)
    }

    @Test
    fun `another file goes as it is, and what only looks like a picture doesn't go at all`() {
        val words = "Just words".toByteArray()
        there(words)
        resolver.file(at).open().run {
            assertFalse(isPicture)
            assertArrayEquals(words, from.readBytes())
        }
        // Not cleaned, so not sent.
        there(photo().copyOf(60))
        assertThrows(NoPicture::class.java) { resolver.file(at).open() }
        assertThrows(NoPicture::class.java) { resolver.photo(at, 1).open() }
        assertNull(shownPicture(words))
    }

    @Test
    fun `a photo that comes in drops is cleaned too`() {
        val photo = photo()
        val drops = { n: Int -> object : FilterInputStream(photo.inputStream()) { override fun available() = 0; override fun read(b: ByteArray, off: Int, len: Int) = super.read(b, off, minOf(len, n)) } }
        for (n in listOf(1, 3, 15)) assertArrayEquals("$n", photo.copyOf(16), firstOf(drops(n)))
        assertArrayEquals(byteArrayOf(1, 2), firstOf(byteArrayOf(1, 2).inputStream()))
        // All of them through the same way as a picked file.
        shadowOf(resolver).registerInputStreamSupplier(at) { drops(1) }
        resolver.file(at).open().run {
            assertTrue(isPicture)
            assertFalse(holds(from.readBytes(), "SECRET"))
        }
    }

    /** A picture of one colour that says it has this many dots: a few bytes, and gigabytes once it is opened. */
    private fun claims(width: Int, height: Int): ByteArray {
        val png = bytesOf(picture(), Bitmap.CompressFormat.PNG)
        // Behind the 8 bytes of its sign: length, IHDR, width, height, five more, and the sum over all but the length.
        val head = png.copyOfRange(12, 29).also { (long(width) + long(height)).copyInto(it, 4) }
        val sum = CRC32().apply { update(head) }.value.toInt()
        return png.copyOf(12) + head + long(sum) + png.drop(33)
    }

    @Test
    fun `a small file that would become gigabytes is no picture`() {
        assertThrows(NoPicture::class.java) { cleaned(ImageDecoder.createSource(ByteBuffer.wrap(claims(20_000, 10_001)))) }
        assertNull(shownPicture(claims(20_000, 10_001)))
        // Asked before anything is painted: the limit itself says no, and not the lack of memory.
        val asked = assertThrows(IOException::class.java) { pictureOf(ImageDecoder.createSource(ByteBuffer.wrap(claims(20_000, 10_001))), 100) }
        assertTrue("$asked", generateSequence<Throwable>(asked) { it.cause }.any { it.message == "Too many dots" })
    }

    @Test
    fun `a drawing with holes stays one, and a large photo becomes one that Score takes`() {
        assertEquals("png", painted(picture().also { it.setPixel(1, 1, 0) }).second)
        val random = Random(1)
        // Noise is the worst there is.
        val noise = Bitmap.createBitmap(IntArray(2_400 * 1_800) { random.nextInt() or (0xff shl 24) }, 2_400, 1_800, Bitmap.Config.ARGB_8888)
        assertTrue(painted(noise).first.size <= 8 * 1024 * 1024)
        assertEquals(Size(3_000, 2_250), fitting(Size(4_000, 3_000), 3_000))
        assertEquals(Size(10, 20), fitting(Size(10, 20), 3_000))
        assertEquals(Size(3_000, 1), fitting(Size(90_000, 2), 3_000))
    }

    @Test
    fun `a picture stays under 7 MB, for a model may not take a larger one`() {
        val random = Random(3)
        // Sharp it would have between 7 and 8 MB.
        fun noise(width: Int, height: Int) = Bitmap.createBitmap(IntArray(width * height) { random.nextInt() or (0xff shl 24) }, width, height, Bitmap.Config.ARGB_8888)
        val dots = 7_600_000L * 10_000 / bytesOf(noise(100, 100), Bitmap.CompressFormat.PNG).size
        val drawing = noise(1_600, (dots / 1_600).toInt())
        val sharp = bytesOf(drawing, Bitmap.CompressFormat.PNG).size
        assertTrue("$sharp", sharp in 7_000_000..8 * 1024 * 1024)
        assertTrue(painted(drawing).first.size < 7_000_000)
        assertTrue(painted(noise(3_000, 3_000)).first.size < 7_000_000)
    }

    @Test
    fun `a name from another app becomes a plain name`() {
        assertEquals("_.._.._etc_passwd", nameOf("/../../etc/passwd"))
        assertEquals("file", nameOf(null))
        assertFalse('\u202e' in nameOf("invoice\u202efdp.exe"))
        val long = nameOf("a".repeat(500) + ".pdf")
        assertTrue(long.length <= 120 && long.endsWith(".pdf"))
        val random = Random(2)
        repeat(2_000) {
            val name = nameOf(String(CharArray(random.nextInt(300)) { random.nextInt(0, 0xffff).toChar() }))
            assertTrue(name.length in 1..120 && name.none { it == '/' || it == '\\' || it.isISOControl() })
        }
    }
}
