package app.score.companion.core.contract

import app.score.companion.core.SoftApproval
import app.score.companion.core.api.ScoreApi
import app.score.companion.core.api.ScreenDetail
import app.score.companion.core.api.ScreenPicture
import app.score.companion.core.link.Linker
import app.score.companion.core.link.Scanned
import app.score.companion.core.link.readLinkCode
import app.score.companion.core.net.Door
import app.score.companion.core.net.Line
import app.score.companion.core.net.PinnedTls
import app.score.companion.core.net.Told
import app.score.companion.core.softIdentity
import java.nio.ByteBuffer
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The screens of the agents against the real door (decision 237): what is read, what a picture is, and one Stop. */
class ScreensTest {
    private fun <T> Told<T>.good(): T = (this as? Told.Good ?: throw AssertionError("$this")).value

    @Test
    fun `an agent at work is watched and stopped, by one press with one key`() = runBlocking {
        RealScore().use { score ->
            val identity = softIdentity()
            val code = (readLinkCode(score.tell("code").jsonObject["code"]!!.jsonPrimitive.content) as Scanned.Good).code
            assertNull(Linker(identity, "x", SoftApproval(), againMs = 50).link(code) { score.tell("confirm $it") })
            fun door() = Door(code.home, null, { Line(it.address, PinnedTls(code.scoreKey, identity), Line.Times(it.connectMs, it.readMs)) }, againMs = 50)
            val (asks, files, pictures) = listOf(door(), door(), door())
            val api = ScoreApi(asks, files, pictures)

            assertTrue(api.screens().good().live.none { it.isLive })
            assertNull(api.home().good().screen)
            val work = score.tell("works").jsonObject
            val (id, run) = work["id"]!!.jsonPrimitive.content to work["run"]!!.jsonPrimitive.content
            assertTrue(api.screens().good().live.single { it.agentId == id }.isLive)
            assertEquals(id, api.home().good().screen?.agentId)

            var now: ScreenDetail = api.screen(id).good()
            assertEquals(run, now.run)
            assertNotNull(now.stop)
            assertTrue(now.steps.isNotEmpty())
            suspend fun picture(isFull: Boolean, after: Long?): ScreenPicture? {
                while (true) {
                    val told = api.screenPicture(id, isFull, after)
                    if (told !is Told.Refused || told.code != "busy") return told.good()
                    delay(200)
                }
            }
            fun widthOf(picture: ScreenPicture) = ByteBuffer.wrap(picture.png, 16, 4).getInt()
            val small = checkNotNull(picture(false, null))
            val full = checkNotNull(picture(true, null))
            assertEquals(now.width!!, widthOf(full))
            assertEquals(now.width / 2, widthOf(small))
            // The same one isn't sent again.
            assertNull(picture(false, small.seq))

            val key = UUID.randomUUID().toString()
            assertFalse(score.tell("over").jsonObject["over"]!!.jsonPrimitive.boolean)
            // Another work than the one that is there is never ended.
            assertEquals("over", (api.stopScreen(id, UUID.randomUUID().toString(), UUID.randomUUID().toString()) as Told.Refused).code)
            api.stopScreen(id, key, run).good()
            // The answer was lost, and the phone says it again.
            api.stopScreen(id, key, run).good()
            repeat(50) { now = api.screen(id).good(); if (now.run != null) delay(100) }
            assertTrue(score.tell("over").jsonObject["over"]!!.jsonPrimitive.boolean)
            assertNull(now.run)
            assertTrue(now.stopped)
            for (one in listOf(asks, files, pictures)) one.close()
        }
    }
}
