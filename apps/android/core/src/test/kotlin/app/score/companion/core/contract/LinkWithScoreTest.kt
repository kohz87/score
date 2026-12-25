package app.score.companion.core.contract

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.held
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.LinkCode
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.Signed
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Address
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Place
import app.score.companion.core.net.Told
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.core.softIdentity
import java.security.Signature
import kotlinx.coroutines.async
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The code the app runs on a phone, against the server the owner runs. Only the keys are in software here. */
class LinkWithScoreTest {
    companion object {
        private val started = lazy { RealScore() }
        private val score by started

        @AfterClass
        @JvmStatic
        fun end() {
            if (started.isInitialized()) score.close()
        }
    }

    private class SoftApproval : ApprovalKey {
        private val key = held("approval")
        override val spki: ByteArray = key.certificate.publicKey.encoded
        override suspend fun sign(bytes: ByteArray): Signed =
            Signed.Good(Signature.getInstance("SHA256withECDSA").apply { initSign(key.keyPair.private); update(bytes) }.sign())
    }

    private fun scan(change: (String) -> String = { it }): LinkCode {
        val text = score.tell("code").jsonObject["code"]!!.jsonPrimitive.content
        return (readLinkCode(change(text)) as Scanned.Good).code
    }

    private fun asks() = score.tell("asks").jsonObject["asks"]!!
    private fun phones() = score.tell("phones").jsonObject["phones"]!!.jsonArray

    /** With the person's yes to the number that stands on both screens. */
    private fun link(identity: PhoneIdentity, approval: ApprovalKey?, name: String = "手机 one"): Pair<Failure?, LinkCode> = runBlocking {
        val code = scan()
        // Linking takes the secret away; the rest stays.
        val end = async {
            Linker(identity, name, approval, againMs = 50).link(code) { number ->
                assertEquals(number, asks().jsonObject["number"]!!.jsonPrimitive.content)
                assertEquals(name, asks().jsonObject["name"]!!.jsonPrimitive.content)
                score.tell("confirm $number")
            }
        }.await()
        end to code
    }

    // Without the outside address: its name is made up, and no test asks the network for one.
    private fun door(code: LinkCode, identity: PhoneIdentity, home: List<Address> = code.home, outside: Address? = null) =
        Door(home, outside, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, it.readMs)) }, againMs = 50)

    private fun <T> Told<T>.good(): T = (this as? Told.Good)?.value ?: throw AssertionError(toString())

    @Test
    fun `links, reads every list, changes its settings, and is thrown out after Remove`() = runBlocking {
        val phone = softIdentity()
        val (end, code) = link(phone, SoftApproval())
        assertNull(end)
        assertTrue(code.secret.all { it == 0.toByte() })

        val door = door(code, phone)
        val api = ScoreApi(door)
        assertTrue(api.hello().good().phone.approves)
        val home = api.home().good()
        assertEquals("helper", home.main?.agentId)
        checkNotNull(home.main)
        assertTrue(api.agents().good().items.any { it.id == "helper" })
        assertTrue(api.chats().good().items.any { it.id == home.main.chatId })
        assertTrue(api.tasks().good().items.any { it.title == "Compare three hosting plans" })
        api.waiting().good()
        api.messages(home.main.chatId, home.main.topicId, 10).good()
        assertEquals(Place.HOME, door.place)

        val device = api.device().good()
        assertEquals("手机 one", device.name)
        assertTrue(device.settings.hideDetails)
        val changed = device.settings.copy(messages = true, quiet = device.settings.quiet.copy(on = true, from = "23:15", timezone = "Asia/Shanghai"))
        assertEquals(changed, api.change(changed).good())
        assertEquals(changed, api.device().good().settings)
        assertTrue(api.change(changed.copy(quiet = changed.quiet.copy(timezone = "Nowhere/Land"))) is Told.Refused)

        // The other place, by the same key.
        val away = door(code, phone, listOf(Address("127.0.0.1", 1)), code.home.single())
        assertTrue(ScoreApi(away).home() is Told.Good)
        assertEquals(Place.OUTSIDE, away.place)

        // Shut and opened again: the phone deletes nothing and is let in as before.
        score.tell("shut")
        assertTrue(api.home() is Told.NotReached)
        score.tell("open")
        assertTrue(api.home() is Told.Good)

        score.tell("remove")
        assertEquals(Told.ShutOut, api.home())
        door.close()
        away.close()
    }

    @Test
    fun `a phone without a fingerprint reader links and can't approve, and unlinks itself`() = runBlocking {
        val phone = softIdentity()
        val (end, code) = link(phone, null, "Old one")
        assertNull(end)
        val api = ScoreApi(door(code, phone))
        assertFalse(api.device().good().approves)
        val before = phones().size
        api.unlink().good()
        assertEquals(before - 1, phones().size)
        assertEquals(Told.ShutOut, api.hello())
    }

    @Test
    fun `without the person's yes nothing is linked`() = runBlocking {
        val before = phones().size
        val phone = softIdentity()
        val code = scan()
        val end = Linker(phone, "x", SoftApproval(), againMs = 50).link(code) { score.tell("refuse") }
        assertEquals(Why.SAID_NO, end?.why)
        assertEquals(before, phones().size)
        assertEquals(Told.ShutOut, ScoreApi(door(code, phone)).hello())
    }

    @Test
    fun `another secret or another key, and no finger, end before any number`() = runBlocking {
        val none: (String) -> Unit = { throw AssertionError("A number was shown") }
        val phone = softIdentity()
        val wrong = "A".repeat(43)
        fun swap(field: String) = { text: String -> text.replace(Regex("\"$field\":\"[^\"]*\""), "\"$field\":\"$wrong\"") }
        assertEquals(Why.CODE_OVER, Linker(phone, "x", null).link(scan(swap("secret")), none)?.why)
        assertEquals(Why.STRANGER, Linker(phone, "x", null).link(scan(swap("key")), none)?.why)
        val shy = object : ApprovalKey by SoftApproval() {
            override suspend fun sign(bytes: ByteArray): Signed = Signed.Not(Failure(Why.FINGER_LOCKED, "7"))
        }
        assertEquals("L5-7", Linker(phone, "x", shy).link(scan(), none)?.code)
        assertEquals(JsonNull, asks())
    }

    @Test
    fun `Cancel while the number shows - Score's page says that the phone stopped, and its yes is refused`() = runBlocking {
        val before = phones().size
        val shown = CompletableDeferred<String>()
        val linking = launch { Linker(softIdentity(), "x", SoftApproval(), againMs = 50).link(scan()) { shown.complete(it) } }
        val number = shown.await()
        assertEquals("false", score.tell("stopped").jsonObject["stopped"]!!.jsonPrimitive.content)
        linking.cancelAndJoin()
        assertEquals("true", score.tell("stopped").jsonObject["stopped"]!!.jsonPrimitive.content)
        val refused = runCatching { score.tell("confirm $number") }.exceptionOrNull()
        assertTrue("$refused", refused is AssertionError && "The phone stopped" in refused.message!!)
        assertEquals(before, phones().size)
    }

    @Test
    fun `Cancel a moment after the yes - the phone takes itself off Score's list`() = runBlocking {
        val before = phones().size
        val shown = CompletableDeferred<String>()
        // It asks so seldom that it hasn't heard the yes yet.
        val linking = launch { Linker(softIdentity(), "x", SoftApproval(), againMs = 4_000).link(scan()) { shown.complete(it) } }
        score.tell("confirm ${shown.await()}")
        assertEquals(before + 1, phones().size)
        linking.cancelAndJoin()
        assertEquals(before, phones().size)
    }
}
