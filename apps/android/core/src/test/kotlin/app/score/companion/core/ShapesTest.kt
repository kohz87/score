package app.score.companion.core

import app.score.companion.core.api.Approval
import app.score.companion.core.api.Chats
import app.score.companion.core.api.Device
import app.score.companion.core.api.Hello
import app.score.companion.core.api.Home
import app.score.companion.core.api.Messages
import app.score.companion.core.api.OtherPart
import app.score.companion.core.api.OtherWaiting
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.Tasks
import app.score.companion.core.api.TextPart
import app.score.companion.core.api.UnknownPart
import app.score.companion.core.api.UnknownWaiting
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
    fun `a card with calls, a line with Add and the start of a task are read, and an older Score has none of them`() {
        val calls = """[{"n":1,"open":true,"names":[{"what":"Winter sale","who":"Shop <news@shop.example>","when":"2026-12-23"}],"args":[],"shown":"{}","said":"May I?"},{"n":2,"open":false,"names":[],"args":[{"name":"id","value":"7"}],"shown":"{}","said":null}]"""
        val list = """{"asks":"server","server":"Gmail","tool":"trash","calls":$calls,"yes":{"question":"Your choice","answer":"Allow once","sends":"choice: ONCE"}}"""
        fun card(more: String) = scoreJson.decodeFromString<Waiting>("""{"items":[{"kind":"approval","id":"b","agentId":"x","agentName":"X","title":"t","command":"","lines":[],"chatId":null$more}]}""").items[0] as Approval
        val read = card(""","list":$list""").list!!
        assertTrue(read.isAskedByServer)
        assertEquals(listOf("Winter sale", "2026-12-23", "May I?"), read.calls[0].run { listOf(names[0].what, names[0].day, said) })
        assertEquals(listOf(true, false), read.calls.map { it.open })
        assertEquals("choice: ONCE", read.yes?.sends)
        assertEquals(null, card("").list)
        fun line(more: String) = scoreJson.decodeFromString<OtherPart>("""{"text":"X isn’t in this room."$more}""").add
        assertEquals(listOf(null, true, false, false), listOf("", "open", "added", "something new").map { state -> if (state.isEmpty()) line("")?.isOpen else line(""","add":{"agentId":"x","state":"$state"}""")?.isOpen })
        val start = """"start":{"wanted":true,"at":"2026-12-27T01:00:00.000Z","timezone":"UTC","by":"you","rule":"done","after":[{"id":"a","key":"T-2","state":"open"}],"late":null}"""
        assertEquals("T-2", scoreJson.decodeFromString<Tasks>("""{"items":[${task.dropLast(1)},$start}]}""").items[0].start?.after?.single()?.key)
    }

    @Test
    fun `what a task needs is read, also of a kind and with a button that this app doesn't know, and an older Score says nothing of it`() {
        fun read(more: String) = scoreJson.decodeFromString<Tasks>("""{"items":[${task.dropLast(1)}$more}]}""").items[0]
        val need = """{"kind":"weather","words":"Waits for sun","why":"It rains.","choices":["Wait"],"buttons":[{"action":"dance","label":"Dance"},{"action":"leave","label":"Leave it","more":1}]}"""
        val now = read(""","need":$need,"said":"It rains.","gaveOut":[{"id":"a","key":"T-7","at":null,"after":[],"asks":true,"paused":false}],"resultNew":false,"gift":"g","colour":7""")
        assertEquals(listOf("weather", "Waits for sun", "It rains."), now.need?.run { listOf(kind, words, why) })
        assertEquals(listOf("Dance", "Leave it"), now.need?.buttons?.map { it.label })
        assertEquals(listOf("It rains.", "T-7", true), listOf(now.said, now.gaveOut.single().key, now.gaveOut.single().asks))
        for (old in listOf("", ""","need":null,"said":null""")) assertEquals(listOf(null, null, 0), read(old).let { listOf(it.need, it.said, it.gaveOut.size) })
        val waiting = scoreJson.decodeFromString<Waiting>("""{"items":[{"kind":"other","id":"start:t","chatId":null,"taskId":"t","text":"X","task":{"title":"Sum up","said":null,"need":$need}},{"kind":"other","id":"b","chatId":null,"taskId":null,"text":"Y"}]}""").items
        assertEquals(listOf("Sum up", null), waiting.map { (it as OtherWaiting).task?.title })
        assertEquals("It is done.", scoreJson.decodeFromString<TaskDetail>("""{"id":"t","title":"x","agentId":null,"chatId":null,"doneAt":null,"result":null,"said":"It is done.","starting":{"parts":[{"kind":"song"}]},"moves":[{"action":"start","label":"Start","asks":"finger"}]}""").run { assertTrue(starting == null && isStartUnread); said })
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
