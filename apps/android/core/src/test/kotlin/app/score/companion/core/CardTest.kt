package app.score.companion.core

import app.score.companion.core.answer.Glimpse
import app.score.companion.core.answer.Review
import app.score.companion.core.answer.Yes
import app.score.companion.core.answer.digestOf
import app.score.companion.core.answer.hasDisguise
import app.score.companion.core.answer.keptOrder
import app.score.companion.core.answer.whyNotHere
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A card and the yes to it. The examples are those of the server's own tests (apps/server/test/fixtures/phone/proofs.json). */
class CardTest {
    private val examples = Json.parseToJsonElement(javaClass.getResource("/proofs.json")!!.readText()).jsonObject
    private fun text(name: String) = examples.getValue(name).jsonPrimitive.content
    private val json = Json { ignoreUnknownKeys = true }
    private fun card(name: String, change: Map<String, JsonElement> = emptyMap()): Approval =
        json.decodeFromJsonElement(JsonObject(examples.getValue(name).jsonObject + change))

    private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

    @Test
    fun `the digest and the signed bytes are the server's, of a plain card and of one with calls`() {
        val phone = text("phoneId")
        assertEquals(text("digest"), digestOf(card("card")))
        assertEquals(text("approvalBytes"), Yes(card("card").id, text("digest"), null).bytes(phone).hex())
        assertEquals(text("jobBytes"), Yes(card("card").id, text("digest"), null, text("covers")).bytes(phone).hex())
        assertEquals(text("listDigest"), digestOf(card("listCard")))
        val ticked = examples.getValue("ticked").jsonArray.map { it.jsonPrimitive.int }
        assertEquals(text("callsBytes"), Yes(card("listCard").id, text("listDigest"), ticked).bytes(phone).hex())
        val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64Url.read(text("approvalKey"), SPKI)!!))
        val signature = Signature.getInstance("SHA256withECDSA").apply { initVerify(key); update(Yes(card("card").id, text("digest"), null).bytes(phone)) }
        assertTrue(signature.verify(java.util.Base64.getUrlDecoder().decode(text("approvalSignature"))))
    }

    @Test
    fun `whatever changes on a card, or is taken from it, changes its digest`() {
        val seen = mutableSetOf<String>()
        for (name in listOf("card", "listCard")) {
            seen += digestOf(card(name))
            val fields = examples.getValue(name).jsonObject
            var changes = 0
            // Every text, number, yes or no of it, however deep, one at a time.
            fun walk(at: JsonElement, put: (JsonElement) -> JsonObject) {
                when (at) {
                    is JsonObject -> at.forEach { (key, value) -> walk(value) { put(JsonObject(at + (key to it))) } }
                    is kotlinx.serialization.json.JsonArray -> {
                        at.forEachIndexed { n, value -> walk(value) { new -> put(kotlinx.serialization.json.JsonArray(at.toMutableList().also { it[n] = new })) } }
                        assertTrue(seen.add(digestOf(json.decodeFromJsonElement(put(kotlinx.serialization.json.JsonArray(at.drop(1)))))) || at.isEmpty())
                    }
                    is JsonPrimitive -> {
                        val other = when {
                            at.isString -> JsonPrimitive(at.content + "x")
                            at.content == "true" || at.content == "false" -> JsonPrimitive(at.content != "true")
                            at.content == "null" -> JsonPrimitive("")
                            else -> JsonPrimitive(at.int + 7)
                        }
                        // No time and no chat are the empty text for the server too.
                        if (put(other).let { new -> listOf("until", "chatId").none { key -> new[key] == JsonPrimitive("") } }) {
                            assertTrue("$at", seen.add(digestOf(json.decodeFromJsonElement(put(other)))))
                            changes += 1
                        }
                    }
                }
            }
            walk(fields) { it as JsonObject }
            assertTrue(changes >= 10)
        }
    }

    @Test
    fun `a card with anything that isn't shown as it is can only be refused here`() {
        val good = card("listCard").let { with(it) }
        assertNull(whyNotHere(good))
        assertNotNull(whyNotHere(with(good, title = "Move 3 conversations", redo = false)))
        for (sign in listOf("\u202e", "\u200b", "\u00ad", "\u2066", "\ufeff", "\u0007", "\r", "\u2028", "\u2800", "\u3164", "\ufe0f", "\udb40\udc41", "\ue000", "\u115f")) {
            assertTrue("%04x".format(sign[0].code), hasDisguise("a${sign}b"))
            assertNotNull(whyNotHere(with(good, title = "Move$sign")))
            assertNotNull(whyNotHere(with(good, call = { Calls.Call(it.n, it.open, it.names, it.args, it.shown + sign, it.said) })))
            assertNotNull(whyNotHere(with(good, call = { Calls.Call(it.n, it.open, listOf(Calls.Name("a", "b$sign")), it.args, it.shown, it.said) })))
        }
        assertFalse(hasDisguise("Plain, “quoted”, 手机 é ß 😀 العربية\n\tnext"))
        assertNotNull(whyNotHere(with(good, call = { Calls.Call(it.n, false, it.names, it.args, it.shown, it.said) })))
        assertEquals("In Score.", whyNotHere(good.run { Approval(id, agentId, agentName, title, command, lines, chatId, list, at, until, digest, "In Score.") }))
    }

    private fun with(card: Approval, title: String = card.title, redo: Boolean = true, call: (Calls.Call) -> Calls.Call = { it }): Approval = card.run {
        val list = list?.run { Calls(asks, server, tool, calls.map(call), yes) }
        val new = Approval(id, agentId, agentName, title, command, lines, chatId, list, at, until, digest)
        if (redo) Approval(id, agentId, agentName, title, command, lines, chatId, list, at, until, digestOf(new)) else new
    }

    /** A card of up to six calls, some of which don't wait any more. */
    private fun Random.card(id: String): Approval {
        val calls = List(nextInt(7)) { Calls.Call(it + 1, nextInt(4) > 0, listOf(Calls.Name("Mail $it", "a@b")), emptyList(), "{}") }
        val list = if (nextInt(4) == 0) null else Calls("score", "Gmail", "trash", calls, if (nextBoolean()) Calls.Yes("Your answer", "Once", "a: b") else null)
        val new = Approval(id, "lead", "lead", "Title ${nextInt(3)}", if (list == null) "ls" else "", List(nextInt(3)) { "line $it" }, null, list, "2026-12-25T18:40:00Z")
        return with(new)
    }

    @Test
    fun `whatever is scrolled, ticked and changed, a yes comes only from the very card that was read to its end, for what is ticked and waits`() {
        var (yeses, changed, refused) = listOf(0, 0, 0)
        forAll(3_000) { random ->
            var card = random.card("a")
            var reviews = Review.all(listOf(card), emptyMap())
            // What the test itself remembers of it, without any of the app's words.
            var read = mutableSetOf<Int>()
            var ticks = card.list?.calls?.filter { it.open }?.map { it.n }?.toMutableSet()
            repeat(25) {
                val review = reviews.getValue("a")
                when (random.nextInt(12)) {
                    0 -> {
                        val next = if (random.nextBoolean()) card else random.card("a")
                        reviews = Review.all(listOf(next), reviews)
                        if (next.digest != card.digest) {
                            read = mutableSetOf()
                            ticks = next.list?.calls?.filter { it.open }?.map { it.n }?.toMutableSet()
                            assertTrue(reviews.getValue("a").isChanged)
                            changed += 1
                        }
                        card = next
                    }
                    1, 2, 3 -> {
                        val (n, on) = random.nextInt(9) to random.nextBoolean()
                        reviews = reviews + ("a" to review.tick(card, n, on))
                        if (card.list?.calls?.any { it.n == n && it.open } == true) if (on) ticks!!.add(n) else ticks!!.remove(n)
                    }
                    else -> {
                        val piece = random.nextInt(-1, 10)
                        reviews = reviews + ("a" to review.saw(Glimpse(card.digest, piece, 0, 100, 300, 100, 20)))
                        if (piece in 0..<Review.piecesOf(card)) read += piece
                    }
                }
                val yes = reviews.getValue("a").yes(card)
                val may = read.size == Review.piecesOf(card) && ticks?.isEmpty() != true && whyNotHere(card) == null
                assertEquals(may, yes != null)
                if (yes == null) refused += 1 else {
                    yeses += 1
                    assertEquals(digestOf(card), yes.digest)
                    assertEquals(ticks?.sorted(), yes.ticked)
                }
                // Never for a card that isn't the one that was read.
                val other = random.card(if (random.nextBoolean()) "a" else "b")
                if (other.digest != card.digest) assertNull(reviews.getValue("a").yes(other))
            }
        }
        assertTrue("$yeses $changed $refused", minOf(yeses, changed, refused) > 1_000)
    }

    @Test
    fun `while the person is at the list nothing they have seen changes places, and everything is there once`() = forAll { random ->
        val (before, now) = List(2) { ('a'..'j').shuffled(random).take(random.nextInt(10)).map(Char::toString) }
        val order = keptOrder(before, now)
        assertEquals(now.sorted(), order.sorted())
        assertEquals(before.filter { it in now }, order.filter { it in before })
        assertEquals(order.filter { it in before }, order.take(order.count { it in before }))
        assertNotEquals(-1, order.size)
    }

    private companion object { const val SPKI = 91 }
}
