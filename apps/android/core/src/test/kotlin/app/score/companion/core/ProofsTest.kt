package app.score.companion.core

import app.score.companion.core.link.Linking
import app.score.companion.core.link.canonical
import app.score.companion.core.link.sha256
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Against what the server's own code made (door/make-vectors.mjs). */
class ProofsTest {
    @Serializable
    private class Vectors(val canonicals: List<Canonical>, val linkings: List<Made>)

    @Serializable
    private class Canonical(val purpose: String, val fields: List<String>, val hex: String)

    @Serializable
    private class Made(
        val name: String, val secret: String, val nonce: String, val scoreKey: String, val scoreKeyHash: String, val phoneKey: String,
        val approvalKey: String, val approvalSignature: String?, val phoneProof: String, val scoreProof: String, val number: String,
    ) {
        val linking get() = Linking(key(scoreKey), key(phoneKey), name, if (approvalKey.isEmpty()) ByteArray(0) else key(approvalKey))
        fun key(text: String) = Base64Url.read(text, SPKI_SIZE)!!
        fun mac(text: String) = Base64Url.read(text, 32)!!
    }

    private val vectors = Json.decodeFromString<Vectors>(javaClass.getResource("/link-vectors.json")!!.readText())

    @Test
    fun `the canonical bytes are the server's`() {
        for (one in vectors.canonicals) {
            val bytes = canonical(one.purpose, *one.fields.map(String::encodeToByteArray).toTypedArray())
            assertEquals(one.hex, bytes.joinToString("") { "%02x".format(it) })
        }
    }

    @Test
    fun `both proofs, the number and the bytes for the finger are the server's`() {
        assertEquals(40, vectors.linkings.size)
        for (one in vectors.linkings) {
            val linking = one.linking
            val (secret, nonce) = one.mac(one.secret) to one.mac(one.nonce)
            assertArrayEquals(one.mac(one.scoreKeyHash), sha256(linking.score))
            assertArrayEquals(one.mac(one.phoneProof), linking.phoneProof(secret))
            assertTrue(linking.isScore(secret, nonce, one.mac(one.scoreProof)))
            assertEquals(one.number, linking.number(secret, nonce))
            one.approvalSignature?.let {
                val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(linking.approval))
                val signature = Signature.getInstance("SHA256withECDSA").apply { initVerify(key); update(linking.approvalKeyBytes()) }
                assertTrue(signature.verify(java.util.Base64.getUrlDecoder().decode(it)))
            }
        }
    }

    @Test
    fun `one other bit anywhere, and Score's proof is worth nothing`() = forAll { random ->
        val one = random.one(vectors.linkings)
        fun ByteArray.bent() = copyOf().also { if (it.isNotEmpty()) it[random.nextInt(it.size)] = (it[0] + 1 + random.nextInt(250)).toByte() }
        val parts = mutableListOf(one.linking.score, one.linking.phone, one.linking.approval, one.mac(one.secret), one.mac(one.nonce), one.mac(one.scoreProof))
        var name = one.name
        val which = random.nextInt(parts.size + 1)
        if (which == parts.size) name += "x" else parts[which] = parts[which].bent()
        val isSame = name == one.name && listOf(one.linking.score, one.linking.phone, one.linking.approval, one.mac(one.secret), one.mac(one.nonce), one.mac(one.scoreProof))
            .zip(parts).all { (a, b) -> a.contentEquals(b) }
        if (isSame) return@forAll
        assertFalse(Linking(parts[0], parts[1], name, parts[2]).isScore(parts[3], parts[4], parts[5]))
    }

    @Test
    fun `two lists of fields never give the same bytes`() = forAll(2_000) { random ->
        fun fields() = List(random.nextInt(4)) { random.text(3, "ab\u0000").encodeToByteArray() }
        val (a, b) = fields() to fields()
        val isSame = a.size == b.size && a.zip(b).all { (x, y) -> x.contentEquals(y) }
        assertEquals(isSame, canonical("p", *a.toTypedArray()).contentEquals(canonical("p", *b.toTypedArray())))
    }
}
