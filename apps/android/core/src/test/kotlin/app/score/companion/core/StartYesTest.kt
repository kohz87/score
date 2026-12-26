package app.score.companion.core

import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.StartReview
import app.score.companion.core.answer.StartYes
import app.score.companion.core.answer.startDigestOf
import app.score.companion.core.answer.whyNotStarted
import app.score.companion.core.api.StartCard
import app.score.companion.core.api.scoreJson
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The yes to a Start, by the worked example that Score's own tests make (`apps/server/test/phone/`). */
class StartYesTest {
    private val example = scoreJson.parseToJsonElement(javaClass.getResource("/start.json")!!.readText()).jsonObject
    private val fields = JsonObject(example.getValue("card").jsonObject + ("digest" to example.getValue("digest")))
    private fun text(name: String) = example.getValue(name).jsonPrimitive.content
    private fun card(of: JsonObject = fields) = scoreJson.decodeFromJsonElement<StartCard>(of)
    private fun whole(card: StartCard, piece: Int) = Glimpse(card.digest, piece, 0, 100, 300, 100, 20)
    private fun read(card: StartCard) = (0..card.parts.size).fold(StartReview.of(card)) { review, n -> review.saw(whole(card, n)) }

    @Test
    fun `both sides mean the same card`() {
        assertEquals(text("digest"), startDigestOf(card()))
        assertNull(whyNotStarted(card()))
        val yes = checkNotNull(read(card()).yes(card(), now = false))
        assertEquals(text("digest"), yes.digest)
        // The example names two tasks; the first of them alone is what this app signs.
        val bytes = yes.bytes(text("phoneId")).joinToString("") { "%02x".format(it) }
        val (head, tasks) = text("startBytes").split("0000000132", limit = 2)
        assertEquals("${head}0000000131${tasks.take((4 + 7 + 4 + 64) * 2)}", bytes)
        val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getUrlDecoder().decode(text("approvalKey"))))
        val signed = text("startBytes").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        assertTrue(Signature.getInstance("SHA256withECDSA").run { initVerify(key); update(signed); verify(Base64.getUrlDecoder().decode(text("signature"))) })
    }

    @Test
    fun `now, another phone, another task and another card are other yeses`() {
        val yeses = listOf(StartYes("a", "d", false), StartYes("a", "d", true), StartYes("b", "d", false), StartYes("a", "e", false))
        val all = yeses.flatMap { listOf(it.bytes("p"), it.bytes("q")) }.map(ByteArray::toList)
        assertEquals(all.size, all.distinct().size)
    }

    @Test
    fun `nothing of a card can change without another digest, and then it can't be started`() {
        val seen = mutableSetOf(text("digest"))
        fun walk(at: JsonElement, put: (JsonElement) -> JsonObject) {
            fun changed(other: JsonElement) {
                val card = card(put(other))
                assertTrue("$at", seen.add(startDigestOf(card)))
                assertNotNull("$at", whyNotStarted(card))
            }
            when (at) {
                is JsonObject -> at.forEach { (key, value) -> if (key != "digest") walk(value) { put(JsonObject(at + (key to it))) } }
                is JsonArray -> {
                    at.forEachIndexed { n, value -> walk(value) { new -> put(JsonArray(at.toMutableList().also { it[n] = new })) } }
                    changed(JsonArray(at.drop(1)))
                }
                is JsonPrimitive -> changed(at.booleanOrNull?.let { JsonPrimitive(!it) } ?: JsonPrimitive(if (at.isString) at.content + "x" else "x"))
            }
        }
        walk(fields) { it as JsonObject }
        assertTrue(seen.size > 30)
    }

    @Test
    fun `a yes comes only after every piece was read, and never from an older card`() {
        val card = card()
        var review = StartReview.of(card)
        for (piece in card.parts.size downTo 0) {
            assertFalse(review.isRead)
            assertNull(review.yes(card, true))
            // Its end alone, all of another card, and pieces that aren't there.
            review = review.saw(Glimpse(card.digest, piece, 40, 100, 300, 100, 20)).saw(Glimpse("other", piece, 0, 100, 300, 100, 20))
            assertFalse(review.isRead)
            review = review.saw(whole(card, piece)).saw(whole(card, piece)).saw(whole(card, 99)).saw(whole(card, -1))
        }
        assertEquals(true, review.yes(card, true)?.now)
        // The same card again keeps what was read; another one of the task starts anew and says so.
        assertTrue(StartReview.of(card(), review).isRead)
        val other = JsonObject(fields + ("title" to JsonPrimitive("Sum up all mails"))).let { it + ("digest" to JsonPrimitive(startDigestOf(card(it)))) }.let(::JsonObject)
        assertNull(whyNotStarted(card(other)))
        assertNull(review.yes(card(other), true))
        assertTrue(StartReview.of(card(other), review).run { isChanged && !isRead })
    }

    @Test
    fun `what can't be shown as it is, is for the web`() {
        fun with(name: String, value: JsonElement) = card(JsonObject(JsonObject(fields + (name to value)).let { it + ("digest" to JsonPrimitive(startDigestOf(card(it)))) }))
        assertNotNull(whyNotStarted(with("title", JsonPrimitive("Pay\u202etxt"))))
        assertNotNull(whyNotStarted(with("folders", JsonArray(listOf(JsonPrimitive("a\u200bb"))))))
        assertNotNull(whyNotStarted(with("rule", JsonPrimitive("whenever"))))
        assertEquals("Not here.", whyNotStarted(with("onlyInScore", JsonPrimitive("Not here."))))
    }
}
