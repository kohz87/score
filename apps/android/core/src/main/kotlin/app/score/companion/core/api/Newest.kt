package app.score.companion.core.api

import app.score.companion.core.AppBuild
import java.security.MessageDigest
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder

/** The app that Score has ready for this phone: which it is, and by what its file is known. */
@Serializable
data class Newest(val build: Int, val version: String, val size: Long, val sha256: String) {
    init {
        require(build > 0) { "build" }
        require(VERSION.matches(version)) { "version" }
        require(size in 1..LARGEST) { "size" }
        require(SHA256.matches(sha256)) { "sha256" }
    }

    /** Never the same one again, nor an older one. */
    val isNewer: Boolean get() = build > AppBuild.number

    /** The very file that Score spoke of. */
    fun isThis(file: ByteArray): Boolean =
        file.size.toLong() == size && MessageDigest.getInstance("SHA-256").digest(file).joinToString("") { "%02x".format(it) } == sha256

    companion object {
        private val VERSION = Regex("[0-9]{1,4}(?:\\.[0-9]{1,4}){1,3}")
        private val SHA256 = Regex("[0-9a-f]{64}")
        private const val LARGEST = 25L * 1024 * 1024
    }
}

/** What isn't one is none: whether a newer app is there never keeps this one from its work. */
@OptIn(ExperimentalSerializationApi::class)
internal object NewestOrNull : KSerializer<Newest?> {
    override val descriptor: SerialDescriptor = Newest.serializer().nullable.descriptor
    override fun serialize(encoder: Encoder, value: Newest?) = error("The phone sends none")
    override fun deserialize(decoder: Decoder): Newest? = (decoder as JsonDecoder).decodeJsonElement().let {
        try { scoreJson.decodeFromJsonElement(Newest.serializer(), it) } catch (_: IllegalArgumentException) { null }
    }
}
