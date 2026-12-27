package app.score.companion.core

import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.ScreenDetail
import app.score.companion.core.api.Screens
import app.score.companion.core.api.scoreJson
import app.score.companion.core.net.Address
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Door
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Road
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** The screens of the agents as they are read, and how a picture is asked for. */
class ScreenShapesTest {
    private val detail = """{"agentId":"designer","state":"live","what":"W","step":"S","lastUsed":"2026-12-27T08:00:00.000Z","stopped":false,"why":null,"run":"r","title":"W","seq":7,"width":1440,"height":900,"steps":[{"at":"2026-12-27T08:00:00.000Z","words":"S","kind":"browser"}],"chat":{"chatId":"c","messageId":"m"},"taskId":null,"stop":{"next":null}}"""

    @Test
    fun `one is read, a newer Score may say more, and one that breaks a rule isn't used`() {
        val read = scoreJson.decodeFromString<ScreenDetail>(detail.replace("\"live\"", "\"asleep\"").replace("{\"agentId", "{\"gift\":1,\"agentId"))
        assertFalse(read.isLive)
        for ((old, new) in listOf("\"designer\"" to "\"..\"", "\"run\":\"r\"" to "\"run\":\"\"", "\"seq\":7" to "\"seq\":-7", "1440" to "0", "T08:00" to "T28:00", "\"m\"" to "\".\""))
            assertThrows("$old $new", IllegalArgumentException::class.java) { scoreJson.decodeFromString<ScreenDetail>(detail.replace(old, new).also { assertFalse(it == detail) }) }
        assertEquals(0, scoreJson.decodeFromString<Screens>("""{"live":[],"rest":[]}""").rest.size)
    }

    private var says: Attempt = Attempt.Answer(204, false, "", tag = "\"7\"")
    private val asked = mutableListOf<Ask>()
    private val road = object : Road {
        override suspend fun ask(ask: Ask): Attempt = says.also { asked += ask }
        override fun close() = Unit
    }
    private fun door() = Door(listOf(Address("10.0.0.1", 1), Address("10.0.0.2", 1)), null, { road }, againMs = 0)
    private val api = ScoreApi(door(), door(), door())

    @Test
    fun `a picture comes with its number, or not at all while it is the same`() = runBlocking {
        assertNull((api.screenPicture("de/signer", true, 7) as Told.Good).value)
        assertEquals("/app/v1/screens/de%2Fsigner/picture" to "size=full&after=7", asked.single().run { path to query })
        says = Attempt.Answer(200, false, "", byteArrayOf(1, 2), "\"1798346120006\"")
        val picture = checkNotNull((api.screenPicture("designer", false, null) as Told.Good).value)
        assertEquals(1_798_346_120_006, picture.seq)
        assertArrayEquals(byteArrayOf(1, 2), picture.png)
        assertEquals("size=small", asked.last().query)
        // Without a number nobody could say later whether it is still the same.
        for (tag in listOf(null, "x")) {
            says = Attempt.Answer(200, false, "", byteArrayOf(1), tag)
            assertEquals(Told.NotUnderstood, api.screenPicture("designer", false, null))
        }
        says = Attempt.Answer(409, true, """{"error":{"code":"not_shown","message":"No."},"state":"off"}""")
        assertEquals("not_shown", (api.screenPicture("designer", false, null) as Told.Refused).code)
    }

    @Test
    fun `a picture that takes too long isn't asked for at the next address too`() = runBlocking {
        val (from, late) = asked.size to Attempt.Silence(Failure(Why.NO_ANSWER, "T"))
        says = late
        api.screenPicture("designer", false, null)
        // This road says nothing of having arrived, so every address is tried; one that has arrived is over.
        assertEquals(2, asked.size - from)
        assertEquals(4L * 1024 * 1024, asked.last().mostBytes)
        assertEquals(true, asked.last().isOfOnePage)
    }
}
