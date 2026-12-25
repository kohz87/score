package app.score.companion.core

import app.score.companion.core.api.Approval
import app.score.companion.core.api.Chats
import app.score.companion.core.api.Device
import app.score.companion.core.api.Hello
import app.score.companion.core.api.Home
import app.score.companion.core.api.Messages
import app.score.companion.core.api.UnknownPart
import app.score.companion.core.api.UnknownWaiting
import app.score.companion.core.api.Tasks
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.Waiting
import app.score.companion.core.api.lineOf
import app.score.companion.core.api.scoreJson
import app.score.companion.core.api.textOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ShapesTest {
    private val task = """{"id":"t","key":"T-1","title":"x","column":"todo","agentId":null,"chatId":null,"note":null,"changedAt":"2026-12-26T10:00:00.000Z"}"""
    private val quiet = """"quiet":{"on":true,"from":"22:00","to":"07:00","timezone":"UTC"}"""
    private val device = """{"id":"5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77","name":"x","linkedAt":"2026-12-26T10:00:00Z","approves":true,"settings":{"waits":true,"done":true,"messages":false,"hideDetails":true,$quiet}}"""

    @Test
    fun `a newer Score may say more, and use kinds this app doesn't know`() {
        val parts = """[{"kind":"text","text":"hi","fromOthers":false},{"kind":"hologram","text":7},{"kind":"steps","count":2,"names":[]}]"""
        val messages = scoreJson.decodeFromString<Messages>(
            """{"asOfSeq":1,"items":[{"id":"m","chatId":"c","topicId":null,"agentId":null,"at":"2026-12-26T10:00:00Z","writing":false,"parts":$parts}],"before":null,"more":1}""",
        )
        assertEquals("hi", (messages.items[0].parts[0] as TextPart).text)
        assertEquals("hologram", (messages.items[0].parts[1] as UnknownPart).kind)
        val waiting = scoreJson.decodeFromString<Waiting>("""{"items":[{"kind":"new","id":"a"},{"kind":"approval","id":"b","agentId":"x","agentName":"X","title":"t","command":"c","lines":["l"],"chatId":null}]}""")
        assertTrue(waiting.items[0] is UnknownWaiting && waiting.items[1] is Approval)
        assertEquals("t", scoreJson.decodeFromString<Tasks>("""{"items":[$task]}""").items[0].id)
        assertEquals("22:00", scoreJson.decodeFromString<Device>(device).settings.quiet.from)
    }

    @Test
    fun `an answer that breaks one rule isn't used`() {
        val bad = listOf<() -> Unit>(
            { scoreJson.decodeFromString<Home>("""{"main":null,"waiting":-1,"working":0}""") },
            { scoreJson.decodeFromString<Home>("""{"main":{"agentId":"a","chatId":"..","topicId":"t"},"waiting":1,"working":0}""") },
            { scoreJson.decodeFromString<Home>("""{"waiting":1,"working":0}""") },
            { scoreJson.decodeFromString<Home>("""{"main":null,"waiting":99999999999,"working":0}""") },
            { scoreJson.decodeFromString<Hello>("""{"api":1,"update":null,"phone":{"id":"../x","name":"x","approves":true}}""") },
            { scoreJson.decodeFromString<Tasks>("""{"items":[${task.replace("2026-12-26T10", "tomorrow")}]}""") },
            { scoreJson.decodeFromString<Tasks>("""{"items":[${task.replace("\"id\":\"t\"", "\"id\":\"\"")}]}""") },
            { scoreJson.decodeFromString<Device>(device.replace("22:00", "24:00")) },
            { scoreJson.decodeFromString<Chats>("""{"items":{}}""") },
            { scoreJson.decodeFromString<Chats>("[".repeat(50_000)) },
        )
        bad.forEachIndexed { n, read -> assertThrows("$n", IllegalArgumentException::class.java) { read() } }
    }

    @Test
    fun `no name can leave its line, hide or turn round, however long it is`() = forAll(2_000) { random ->
        val text = random.text(400, "ab \n\t\u0000\u202e\u2066\u200b\u2028手\ud83d\udcf1")
        val line = lineOf(text, 50)
        assertTrue(line.length <= 50)
        assertFalse(Regex("[\\n\\t\\u0000\\u202e\\u2066\\u200b\\u2028]").containsMatchIn(line))
        val several = textOf(text, 50)
        assertTrue(several.length <= 50)
        assertFalse(Regex("[\\u0000\\u202e\\u2066\\u2028]").containsMatchIn(several))
    }
}
