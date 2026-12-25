package app.score.companion.core.link

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

// What the phone and Score prove to each other above TLS: docs/APP-API.md, "Linking". The other side of this file is
// apps/server/src/phone/proofs.ts; the test compares the two byte for byte.

/** One reading only: each field with its length before it. The first says what is being proved. */
fun canonical(purpose: String, vararg fields: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    for (field in listOf(purpose.encodeToByteArray(), *fields)) {
        out.write(ByteBuffer.allocate(4).putInt(field.size).array())
        out.write(field)
    }
    return out.toByteArray()
}

fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

/** Both ends as this side sees them, and what the phone says of itself. `approval` is empty when there is no such key. */
class Linking(val score: ByteArray, val phone: ByteArray, val name: String, val approval: ByteArray) {
    private fun said(purpose: String, vararg more: ByteArray) =
        canonical(purpose, score, phone, name.encodeToByteArray(), approval, *more)

    fun phoneProof(secret: ByteArray): ByteArray = mac(secret, said("score link phone v1"))

    fun isScore(secret: ByteArray, nonce: ByteArray, proof: ByteArray): Boolean =
        MessageDigest.isEqual(mac(secret, said("score link score v1", nonce)), proof)

    /** What the second key signs, with the owner's finger. */
    fun approvalKeyBytes(): ByteArray = said("score link approval key v1")

    /** Six digits for the eyes, on both screens. */
    fun number(secret: ByteArray, nonce: ByteArray): String {
        val first = ByteBuffer.wrap(mac(secret, said("score link number v1", nonce))).getLong()
        val digits = java.lang.Long.remainderUnsigned(first, 1_000_000).toString().padStart(6, '0')
        return "${digits.take(3)} ${digits.drop(3)}"
    }
}

private fun mac(secret: ByteArray, bytes: ByteArray): ByteArray =
    Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(secret, "HmacSHA256")) }.doFinal(bytes)
