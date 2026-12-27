package app.score.companion.core

import app.score.companion.core.answer.AgentsYes
import app.score.companion.core.api.AgentModels
import app.score.companion.core.api.AgentsActed
import app.score.companion.core.api.AgentsSettings
import app.score.companion.core.api.ModelChoice
import app.score.companion.core.api.Report
import app.score.companion.core.api.Spend
import app.score.companion.core.api.barMoney
import app.score.companion.core.api.money
import app.score.companion.core.api.pastWords
import app.score.companion.core.api.scoreJson
import app.score.companion.core.api.tokens
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.random.Random
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reports and the agents' settings as they are read, said and signed. */
class ReportsTest {
    private val spend = """{"usd":1.5,"estimated":false,"unknownRuns":0,"counted":true,"openRuns":0}"""
    private fun report(more: String = "") = """{"range":"7d","timezone":"UTC","at":"2026-12-27T08:00:00.000Z","billed":$spend,"tokens":{"read":9,"written":1,"some":false},"bars":[{"label":"Mon","usd":null,"some":true}],"coding":{"usd":2,"atMost":true,"noPriceRuns":1,"notCounted":0},"agents":[{"id":"a","name":"A","color":"#aabbcc","shape":"ball","finished":1,"spend":null}],"wrong":{"items":[{"id":"w","title":"T","why":null,"at":"2026-12-27T07:00:00.000Z","agentId":null,"count":1,"taskId":"t","chatId":null,"topicId":null}],"more":0}$more}"""

    @Test
    fun `a report is read, a newer Score may say more, and one that breaks a rule isn't used`() {
        val read = scoreJson.decodeFromString<Report>(report(""","gift":1"""))
        assertEquals("t", read.wrong.items.single().taskId)
        assertNull(read.agents.single().spend)
        for ((old, new) in listOf(
            "\"usd\":1.5" to "\"usd\":-1.5", "\"usd\":2" to "\"usd\":-2", "\"finished\":1" to "\"finished\":-1", "\"taskId\":\"t\"" to "\"taskId\":\"..\"", "T08:00" to "T28:00",
            "\"count\":1" to "\"count\":0", "\"read\":9" to "\"read\":-9", "\"billed\":$spend," to "",
        )) assertThrows("$old $new", IllegalArgumentException::class.java) { scoreJson.decodeFromString<Report>(report().replace(old, new).also { assertFalse(it == report()) }) }
    }

    @Test
    fun `what isn't known is said, and an amount never looks like nothing`() {
        val random = Random(20261227)
        repeat(5_000) {
            val usd = if (random.nextInt(5) == 0) null else random.nextDouble() * listOf(0.001, 1.0, 5_000.0).random(random)
            val one = Spend(usd, random.nextBoolean(), random.nextInt(3), random.nextBoolean(), random.nextInt(3))
            val words = one.words()
            if (usd == null) assertFalse(words, '$' in words) else assertTrue(words, words.startsWith(money(usd)))
            if (one.unknownRuns > 0) assertTrue(words, if (one.counted) "${one.unknownRuns} run" in words else "some runs not known" in words)
            if (one.openRuns > 0) assertTrue(words, "${one.openRuns} still running" in words)
            if (usd != null && usd > 0) assertFalse(listOf("$0.00", "0").any { it == money(usd) || it == barMoney(usd) })
        }
        assertEquals("unknown", Spend(null).words())
        assertEquals("$1.02 estimated · 1 run not known", Spend(1.02, true, 1).words())
        assertEquals(listOf("$0.00", "<$0.01", "$2.57", "$1,204.50"), listOf(0.0, 0.004, 2.57, 1_204.5).map(::money))
        assertEquals(listOf("0", "<0.01", "0.42", "12", "1.2K"), listOf(0.0, 0.004, 0.42, 12.4, 1_204.5).map(::barMoney))
        assertEquals(listOf("no price", "≈ $14.20", "≈ $14.20 at most"), listOf(Report.Coding(null), Report.Coding(14.2), Report.Coding(14.2, true)).map { it.words() })
        assertEquals("Not in it: 2 runs of a model without a price, 1 run without tokens.", Report.Coding(1.0, noPriceRuns = 2, notCounted = 1).gap())
    }

    @Test
    fun `what happened is said with its day`() {
        val now = LocalDateTime.of(2026, 12, 25, 19, 42)
        val all = listOf("2026-12-25T14:10:00Z", "2026-12-24T09:30:00Z", "2026-12-23T14:10:00Z", "2026-12-19T00:05:00Z", "2026-12-18T14:10:00Z", "2025-12-18T14:10:00Z").map { pastWords(Instant.parse(it), now, ZoneId.of("UTC")) }
        assertEquals(listOf("today 14:10", "yesterday 9:30", "Wed 14:10", "Sat 0:05", "18 Dec 14:10", "18 Dec 2025, 14:10"), all)
    }

    @Test
    fun `tokens are said as one says them`() {
        assertEquals(listOf("0", "940", "9,999", "214,000", "999,000", "1 million", "3.1 million", "1,250 million"), listOf<Long>(0, 940, 9_999, 213_501, 999_499, 999_500, 3_140_000, 1_250_000_000).map(::tokens))
        assertEquals("At least 940 tokens read, 12 written", Report.Tokens(940, 12, true).words())
    }

    @Test
    fun `both sides sign the same bytes for a Resume and another model`() {
        val example = scoreJson.parseToJsonElement(javaClass.getResource("/agents.json")!!.readText()).jsonObject
        val phoneId = example.getValue("phoneId").jsonPrimitive.content
        val seen = "2026-12-27T08:15:30.123Z"
        val all = listOf(AgentsYes.ResumeAll(seen), AgentsYes.Resume("builder", "Builder", seen), AgentsYes.Model("builder", "Builder", "Small", seen, ModelChoice("one", "café-large"), ModelChoice("other", "vendor/small:free")))
        assertEquals(example.getValue("all").jsonArray.map { it.jsonObject.getValue("bytes").jsonPrimitive.content }, all.map { yes -> yes.bytes(phoneId).joinToString("") { "%02x".format(it) } })
        assertEquals(listOf("Resume all agents", "Resume Builder", "Give Builder the model Small"), all.map { it.title })
        assertEquals("Give Builder the model Small of Work", AgentsYes.Model("b", "Builder", "Small", seen, ModelChoice("one", "l"), ModelChoice("two", "s"), "Work").title)
        // A name with signs that nobody sees, here one that turns the text around, can't make the question say something else.
        assertEquals("Resume a b", AgentsYes.Resume("a", "a${0x202e.toChar()}\nb", seen).title)
    }

    @Test
    fun `the agents are read, and who didn't follow is said`() {
        fun agent(id: String, paused: String) = """{"id":"$id","name":"$id","role":"r","color":"#aabbcc","shape":"ball","pausedAt":$paused,"runsOn":"m","model":{"providerId":"p","model":"m"},"changedAt":null}"""
        fun settings(all: String) = """{"everyonePausedAt":$all,"items":[${agent("a", "null")},${agent("b", "\"2026-12-27T08:00:00Z\"")}]}"""
        assertEquals(1, scoreJson.decodeFromString<AgentsSettings>(settings("null")).paused)
        assertEquals(2, scoreJson.decodeFromString<AgentsSettings>(settings("\"2026-12-27T08:00:00Z\"")).paused)
        assertThrows(IllegalArgumentException::class.java) { scoreJson.decodeFromString<AgentsSettings>(settings("\"now\"")) }
        fun left(n: Int) = scoreJson.decodeFromString<AgentsActed>("""{"agents":${settings("null")},"left":[${List(n) { """{"agentId":"a","name":"A$it","tasks":${it + 1}}""" }.joinToString(",")}]}""").leftWords(isPause = true)
        assertNull(left(0))
        assertEquals("Paused, but these tasks couldn’t be held: 1 of A0, 2 of A1, 3 of A2 and 2 more. Press “Pause again” here.", left(5))
        val item = scoreJson.decodeFromString<AgentModels.Item>("""{"providerId":"p","model":"m","label":"M","connection":"One","contextTokens":200000,"price":"unknown","fallback":false}""")
        assertEquals("One · takes 200,000 tokens at once · its cost will be “not known” in Reports", item.about())
    }
}
