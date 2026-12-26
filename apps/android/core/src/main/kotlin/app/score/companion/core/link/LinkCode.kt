package app.score.companion.core.link

import app.score.companion.core.Base64Url
import app.score.companion.core.net.Address
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** What stands in the QR code. Not a data class: its words must never show the secret. */
class LinkCode(
    /** SHA-256 of Score's public key. The phone speaks with nobody else. */
    val scoreKey: ByteArray,
    val secret: ByteArray,
    val link: List<Address>,
    val home: List<Address>,
    val outside: Address?,
) {
    /** When linking is over, however it ended. */
    fun forget() = secret.fill(0)

    override fun toString() = "LinkCode"
}

sealed interface Scanned {
    class Good(val code: LinkCode) : Scanned

    /** Some other QR code. */
    data object NotScore : Scanned

    /** Score's, of a version this app doesn't know. */
    data object Newer : Scanned
}

private const val LONGEST = 2000
private const val MOST_ADDRESSES = 8

/** Whatever a camera may bring. It never throws; what isn't exactly a code of Score is `NotScore`. */
fun readLinkCode(text: String): Scanned {
    if (text.length > LONGEST) return Scanned.NotScore
    val json = try {
        Json.parseToJsonElement(text) as? JsonObject
    } catch (_: IllegalArgumentException) {
        null
    } ?: return Scanned.NotScore
    val version = (json["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toIntOrNull()
    if (version == null || version < 1 || "key" !in json) return Scanned.NotScore
    if (version > 1) return Scanned.Newer
    val key = json.text("key")?.let { Base64Url.read(it, 32) }
    val secret = json.text("secret")?.let { Base64Url.read(it, 32) }
    val link = json.homeAddresses("link")
    val home = json.homeAddresses("home")
    val outside = json["outside"].let { if (it == null || it is JsonNull) null else Address.read(it.text()) ?: return Scanned.NotScore }
    if (key == null || secret == null || link == null || home == null || link.isEmpty()) return Scanned.NotScore
    if (home.isEmpty() && outside == null) return Scanned.NotScore
    return Scanned.Good(LinkCode(key, secret, link, home, outside))
}

private fun JsonElement?.text(): String = (this as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()

private fun JsonObject.text(name: String): String? = this[name].text().ifEmpty { null }

/** Linking happens at home only, so an address there that isn't one of a home network isn't Score's. */
private fun JsonObject.homeAddresses(name: String): List<Address>? {
    val list = this[name] as? JsonArray ?: return null
    if (list.size > MOST_ADDRESSES) return null
    return list.map { one -> Address.read(one.text())?.takeIf { it.isHome } ?: return null }.distinct()
}
