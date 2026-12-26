package app.score.companion.core.keep

import app.score.companion.core.Base64Url
import app.score.companion.core.net.Address
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** How this phone is told of something while nobody looks at the app. */
enum class Way { AT_ONCE, NOW_AND_THEN, NOT }

/** All that the phone keeps: where its Score is, by which key it knows it, and three wishes. No name, chat, task or secret. */
data class LinkRecord(
    /** base64url of the SHA-256 of Score's public key. */
    val scoreKey: String,
    val home: List<Address>,
    val outside: Address?,
    /** Kept here as well as in Score, for it counts before Score has answered. */
    val hideDetails: Boolean = true,
    val lockAfterMinutes: Int = 5,
    /** Null: the person wasn't asked yet, and nothing runs. */
    val way: Way? = null,
    /** The newest app that the bell has told of; it does so once. */
    val toldOfApp: Int = 0,
) {
    init {
        require(Base64Url.read(scoreKey, 32) != null) { "key" }
        require(home.isNotEmpty() || outside != null) { "address" }
        require(lockAfterMinutes in LOCK_CHOICES) { "lock" }
    }

    fun toBytes(): ByteArray = json.encodeToString(
        Stored.serializer(),
        Stored(1, scoreKey, home.map(Address::toString), outside?.toString(), hideDetails, lockAfterMinutes, way, toldOfApp),
    ).encodeToByteArray()

    companion object {
        /** Minutes away until the app asks for the finger again. */
        val LOCK_CHOICES = listOf(0, 5, 30)
        private val json = Json

        /** Null for anything that isn't a whole record. */
        fun read(bytes: ByteArray): LinkRecord? = try {
            val stored = json.decodeFromString<Stored>(bytes.decodeToString(throwOnInvalidSequence = true))
            val address = { text: String -> requireNotNull(Address.read(text)) }
            require(stored.v == 1)
            LinkRecord(stored.scoreKey, stored.home.map(address), stored.outside?.let(address), stored.hideDetails, stored.lockAfterMinutes, stored.way, stored.toldOfApp)
        } catch (_: IllegalArgumentException) {
            null
        } catch (_: CharacterCodingException) {
            null
        }
    }

    @Serializable
    private class Stored(
        val v: Int, val scoreKey: String, val home: List<String>, val outside: String?,
        val hideDetails: Boolean, val lockAfterMinutes: Int, val way: Way? = null, val toldOfApp: Int = 0,
    )
}
