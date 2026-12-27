package app.score.companion

import app.score.companion.core.answer.AgentsYes
import app.score.companion.core.api.ModelChoice
import app.score.companion.core.link.Signed
import app.score.companion.core.net.Ask
import app.score.companion.core.net.Attempt
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Why
import app.score.companion.model.AppModel
import app.score.companion.model.At
import app.score.companion.model.Connection
import app.score.companion.model.Look
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Settling
import app.score.companion.model.Shown
import java.time.Instant
import kotlin.random.Random
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The pages under You as the model keeps them, against a made-up Score that answers as `phone/api/agents.ts` does. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class SettlingTest : MadeUpLive() {
    private var all: String? = null
    private val paused = mutableMapOf<String, String?>("a" to null, "b" to null)
    private var model = ModelChoice("one", "large")
    private var changedAt = stamp(0)
    private var ticks = 0
    private var approves = true
    private var left = ""
    private var others = ""
    private val acts = mutableListOf<String>()

    private fun stamp(n: Int) = Instant.parse("2026-12-25T08:00:00Z").plusSeconds(n.toLong()).toString()
    private fun next() = stamp(++ticks)
    private fun said(text: String?) = if (text == null) "null" else "\"$text\""
    private fun choice(it: ModelChoice) = """{"providerId":"${it.providerId}","model":"${it.model}"}"""
    private fun agents() = """{"everyonePausedAt":${said(all)},"items":[${paused.entries.joinToString(",") { (id, at) -> """{"id":"$id","name":"$id","role":"","color":"#aabbcc","shape":"ball","pausedAt":${said(at)},"runsOn":"${model.model}","model":${choice(model)},"changedAt":${said(changedAt)}}""" }}]}"""
    private fun no(status: Int, code: String, message: String) = Attempt.Answer(status, true, """{"error":{"code":"$code","message":"$message"}}""")
    private val changed get() = no(409, "changed", "This changed since you read it, so nothing was done. Read it again.")

    private fun settles(ask: Ask): Attempt? {
        val path = ask.path.removePrefix("/app/v1")
        if (path == "/device" && !approves) return ok("""{"id":"$id","name":"x","linkedAt":"$at","approves":false,"settings":$settings}""")
        if (path == "/reports") return ok("""{"range":"7d","timezone":"UTC","at":"$at","billed":{"usd":1,"estimated":false,"unknownRuns":0,"counted":true,"openRuns":0},"tokens":null,"bars":[],"coding":null,"agents":[],"wrong":{"items":[],"more":0}}""")
        if (path == "/settings/agents") return ok(agents())
        if (path.endsWith("/models")) return ok("""{"now":${choice(model)},"changedAt":${said(changedAt)},"items":[${listOf("large", "small").joinToString(",") { """{"providerId":"one","model":"$it","label":"$it","connection":"One","contextTokens":null,"price":"known","fallback":false}""" }}$others],"more":0,"unread":[]}""")
        if (ask.method != "POST" || !path.startsWith("/settings/")) return null
        val body = ask.json!!
        val seen = Regex("\"seen\":\"([^\"]+)\"").find(body)?.groupValues?.get(1)
        val who = path.split('/').getOrNull(3).orEmpty()
        when (path.substringAfterLast('/')) {
            "pause-all" -> if (seen != all) return changed else all = all ?: next()
            "resume-all" -> if (seen != all) return changed else all = null
            "pause" -> if (seen != paused[who]) return changed else paused[who] = paused[who] ?: next()
            "resume" -> if (seen != paused[who]) return changed else paused[who] = null
            "model" -> if (seen != changedAt || "\"from\":${choice(model)}" !in body) return changed else {
                val (by, name) = Regex("\"to\":\\{\"providerId\":\"(\\w+)\",\"model\":\"(\\w+)\"").find(body)!!.destructured
                model = ModelChoice(by, name)
                changedAt = next()
            }
        }
        acts += path.removePrefix("/settings/")
        return ok("""{"agents":${agents()},"left":[$left]}""")
    }

    private fun TestScope.on(page: Page?, before: suspend (Ask) -> Attempt? = { null }): AppModel {
        says = { before(it) ?: settles(it) }
        return start().also { it.show(Shown(At.YOU, page = page)); advanceTimeBy(1_000); runCurrent() }
    }
    private fun TestScope.press(model: AppModel, go: Settling.() -> Unit) { checkNotNull(model.settling).go(); advanceTimeBy(500); runCurrent() }
    private val AppModel.said get() = inside.value.notice

    @Test
    fun `only what the page shows is read, Reports not more than twice a minute, and the models once`() = test {
        val model = on(null)
        assertEquals(1.0, model.inside.value.you.reports.getValue(Page.WEEK).billed.usd)
        assertEquals(2, model.inside.value.you.agents?.items?.size)
        repeat(20) { event("changed", """{"what":"agent","id":"a"}"""); advanceTimeBy(1_000) }
        assertEquals(1, asked.count { it.second == "GET /reports" })
        advanceTimeBy(30_000)
        assertEquals(2, asked.count { it.second == "GET /reports" })
        model.show(Shown(At.YOU, page = Page(PageKind.MODEL, "a")))
        advanceTimeBy(5_000)
        val from = asked.size
        repeat(20) { event("changed", """{"what":"agent","id":"a"}"""); advanceTimeBy(1_000) }
        assertEquals(setOf("GET /settings/agents", "GET /agents", "GET /home"), asked.drop(from).map { it.second }.toSet())
        assertEquals(1, asked.count { it.second.endsWith("/models") })
        // Nowhere else is any of it asked.
        model.show(Shown(At.CHATS))
        advanceTimeBy(5_000)
        val then = asked.size
        repeat(5) { event("changed", """{"what":"agent","id":"a"}"""); advanceTimeBy(3_000) }
        assertTrue(asked.drop(then).none { "settings" in it.second || "reports" in it.second })
    }

    @Test
    fun `an older Score is told plainly, on its page and without a trouble of the connection`() = test {
        val model = on(Page(PageKind.REPORTS, "4w")) { ask -> if ("settings" in ask.path || "reports" in ask.path) no(404, "not_found", "Couldn’t find that.") else null }
        assertTrue(model.inside.value.you.troubles.getValue(Look.Reports("4w")).startsWith("Your Score is older than this app"))
        assertTrue(model.inside.value.connection is Connection.Here)
        model.show(Shown(At.YOU, page = Page(PageKind.AGENTS)))
        advanceTimeBy(1_000)
        assertTrue(model.inside.value.you.troubles.getValue(Look.Agents).startsWith("Your Score is older than this app"))
    }

    @Test
    fun `NEW A7-14, silence about one page is a trouble of that page, on You too, and only that of Score is one of the connection`() = test {
        val hangs = mutableSetOf("/models")
        val model = on(Page(PageKind.AGENTS)) { ask -> if (hangs.any { ask.path.endsWith(it) }) { delay(8_000); silence } else null }
        fun troubles() = model.inside.value.you.troubles.keys
        fun isHere() = model.inside.value.connection is Connection.Here
        model.show(Shown(At.YOU, page = Page(PageKind.MODEL, "a")))
        repeat(60) { advanceTimeBy(1_000); runCurrent(); assertTrue("$it", isHere()) }
        assertEquals(setOf<Look>(Look.Models("a")), troubles())
        // Not again by itself, but when the person wants it. (This road can't say that Score has the question, so the door asks twice.)
        assertEquals(2, asked.count { it.second.endsWith("/models") })
        hangs.clear()
        model.again()
        advanceTimeBy(1_000)
        assertEquals(2, model.inside.value.you.models["a"]?.items?.size)
        assertEquals(emptySet<Look>(), troubles())
        // Reports on You, also when that is where the app opens.
        hangs += "/reports"
        val from = asked.size
        val opened = start().also { it.show(Shown(At.YOU)) }
        advanceTimeBy(2_000)
        assertTrue(opened.inside.value.connection is Connection.Here)
        assertEquals(2, opened.inside.value.you.agents?.items?.size)
        repeat(120) { advanceTimeBy(1_000); runCurrent(); assertTrue("$it", opened.inside.value.connection is Connection.Here) }
        assertEquals(setOf<Look>(Look.Reports(Page.WEEK)), opened.inside.value.you.troubles.keys)
        // It tries again by itself, now and then.
        assertTrue(asked.drop(from).count { it.second.endsWith("/reports") } in 4..8)
        hangs.clear()
        advanceTimeBy(40_000)
        assertEquals(emptySet<Look>(), opened.inside.value.you.troubles.keys)
        // Score itself is gone while the page waits: said at once.
        opened.show(Shown(At.YOU, page = Page(PageKind.MODEL, "a")))
        isThere = false
        advanceTimeBy(1_000)
        assertTrue(opened.inside.value.connection is Connection.NotReached)
    }

    @Test
    fun `NEW A7-15, a Pause that left tasks can be pressed again until all are held`() = test {
        val model = on(Page(PageKind.AGENTS))
        left = """{"agentId":"a","name":"a","tasks":2}"""
        press(model) { pause("a") }
        assertEquals("Paused, but these tasks couldn’t be held: 2 of a. Press “Pause again” here.", model.said)
        assertEquals(setOf("a"), model.inside.value.you.notHeld)
        press(model) { pauseAll() }
        assertEquals(setOf("a", ""), model.inside.value.you.notHeld)
        left = ""
        press(model) { pause("a") }
        press(model) { pauseAll() }
        assertEquals(emptySet<String>(), model.inside.value.you.notHeld)
        assertEquals(listOf("agents/a/pause", "pause-all", "agents/a/pause", "pause-all"), acts)
        left = """{"agentId":"a","name":"a","tasks":1}"""
        press(model) { resumeAll() }
        assertEquals("Resumed, but these tasks are still held: 1 of a. Pause and resume once more to free them.", model.said)
        assertEquals(emptySet<String>(), model.inside.value.you.notHeld)
    }

    @Test
    fun `the finger's question names the connection when the model's name alone doesn't say which`() = test {
        others = listOf("small", "tiny").joinToString("") { """,{"providerId":"two","model":"$it","label":"$it","connection":"Work","contextTokens":null,"price":"known","fallback":false}""" }
        val model = on(Page(PageKind.MODEL, "a"))
        fun item(connection: String, name: String) = model.inside.value.you.models.getValue("a").items.first { it.connection == connection && it.model == name }
        val large = item("One", "large")
        press(model) { model("a", item("One", "small")) }
        press(model) { model("a", large) }
        press(model) { model("a", item("Work", "tiny")) }
        assertEquals(listOf("small of One", "large", "tiny of Work").map { "Give a the model $it" }, phone.signed.map { it.first })
    }

    @Test
    fun `Pause goes at once, Resume and a model with the finger on exactly what was seen`() = test {
        val model = on(Page(PageKind.AGENTS))
        press(model) { pause("a") }
        assertEquals("a is paused.", model.said)
        assertEquals(0, phone.signed.size)
        val since = paused.getValue("a")!!
        assertEquals(since, model.inside.value.you.agents?.find("a")?.pausedAt)
        press(model) { resume("a") }
        phone.signed.single().let { (title, bytes) ->
            assertEquals("Resume a", title)
            assertArrayEquals(AgentsYes.Resume("a", "a", since).bytes(id), bytes)
        }
        assertEquals("a may work again.", model.said)
        model.show(Shown(At.YOU, page = Page(PageKind.MODEL, "a")))
        advanceTimeBy(1_000)
        val small = model.inside.value.you.models.getValue("a").items.last()
        press(model) { model("a", small) }
        assertEquals(ModelChoice("one", "small"), model.inside.value.you.agents?.find("a")?.model)
        assertEquals("Give a the model small", phone.signed.last().first)
        // The one it has already is no change.
        press(model) { model("a", small) }
        assertEquals(2, phone.signed.size)
        press(model) { pause("b") }
        press(model) { pauseAll() }
        press(model) { resumeAll() }
        assertEquals("Resumed. b was paused alone and stays so.", model.said)
        assertEquals(listOf("agents/a/pause", "agents/a/resume", "agents/a/model", "agents/b/pause", "pause-all", "resume-all"), acts)
    }

    @Test
    fun `without the finger, without the key and without Score nothing is changed, and it is said`() = test {
        all = next()
        val model = on(Page(PageKind.AGENTS))
        phone.asks = { Signed.Not(Failure(Why.NO_FINGER)) }
        press(model) { resumeAll() }
        assertEquals("Nothing was changed.", model.said)
        phone.asks = { null }
        says = { if (it.method == "POST") Attempt.Silence(Failure(Why.NO_NETWORK)) else settles(it) }
        press(model) { resumeAll() }
        assertEquals("This phone has no network. Nothing was changed.", model.said)
        assertEquals(emptyList<String>(), acts)
        approves = false
        says = ::settles
        model.again()
        advanceTimeBy(3_000)
        val signed = phone.signed.size
        press(model) { resumeAll() }
        assertEquals(signed to emptyList<String>(), phone.signed.size to acts)
        assertTrue(model.said, model.said!!.startsWith("This phone can’t ask who holds it"))
    }

    @Test
    fun `what moved on is refused, said and read anew, and a second press meanwhile counts for nothing`() = test {
        val model = on(Page(PageKind.AGENTS))
        paused["a"] = next()
        model.settling!!.pause("a")
        model.settling!!.pause("b")
        advanceTimeBy(3_000)
        assertEquals("This changed since you read it, so nothing was done. Read it again.", model.said)
        assertEquals(emptyList<String>(), acts)
        assertNull(paused["b"])
        assertEquals(paused["a"], model.inside.value.you.agents?.find("a")?.pausedAt)
    }

    @Test
    fun `in any order of presses here and changes elsewhere, the page ends as Score is, and every act was for what stood here`() {
        for (seed in 1..60) test {
            val random = Random(seed)
            all = null; paused.keys.forEach { paused[it] = null }; acts.clear()
            val model = on(Page(PageKind.AGENTS)) { delay(random.nextLong(40)); null }
            repeat(25) {
                val now = checkNotNull(model.inside.value.you.agents)
                val signedBefore = phone.signed.size
                when (random.nextInt(7)) {
                    0 -> { all = if (all == null) next() else null; event("changed", """{"what":"home","id":null}""") }
                    1 -> { val who = listOf("a", "b").random(random); paused[who] = if (paused[who] == null) next() else null; event("changed", """{"what":"agent","id":"$who"}""") }
                    2 -> model.settling!!.pauseAll()
                    3 -> model.settling!!.resumeAll()
                    4 -> model.settling!!.pause("a").also { runCurrent(); assertEquals(signedBefore, phone.signed.size) }
                    5 -> if (now.find("a")?.pausedAt == null) { model.settling!!.resume("a"); runCurrent(); assertEquals(signedBefore, phone.signed.size) } else model.settling!!.resume("a")
                    else -> model.settling!!.pause("b")
                }
                advanceTimeBy(random.nextLong(600))
            }
            advanceTimeBy(3_000)
            // The last word is somebody else's, and nobody presses anything here that would have read it anew.
            if (random.nextBoolean()) { all = if (all == null) next() else null; event("changed", """{"what":"home","id":null}""") }
            else { paused["b"] = if (paused["b"] == null) next() else null; event("changed", """{"what":"agent","id":"b"}""") }
            advanceTimeBy(10_000)
            runCurrent()
            val end = checkNotNull(model.inside.value.you.agents)
            assertEquals("seed $seed", listOf(all, paused["a"], paused["b"]), listOf(end.everyonePausedAt, end.find("a")?.pausedAt, end.find("b")?.pausedAt))
            assertFalse(Settling.isBusy(model.inside.value))
            model.leftScreen()
        }
    }
}
