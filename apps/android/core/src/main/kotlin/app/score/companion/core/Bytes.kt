package app.score.companion.core

import java.util.Base64

/** base64url without padding, in its one spelling: text that says the same bytes in another way is refused. */
object Base64Url {
    fun of(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    /** Null unless `text` is exactly the spelling of `size` bytes. */
    fun read(text: String, size: Int): ByteArray? {
        if (text.length != (size * 4 + 2) / 3) return null
        val bytes = try {
            Base64.getUrlDecoder().decode(text)
        } catch (_: IllegalArgumentException) {
            return null
        }
        return bytes.takeIf { it.size == size && of(it) == text }
    }
}

/** An EC P-256 key as SPKI (DER) with an uncompressed point is always this long. */
const val SPKI_SIZE = 91
