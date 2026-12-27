package app.score.companion

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.ScreenDetail
import app.score.companion.core.api.ScreenRow
import app.score.companion.core.api.Screens
import app.score.companion.core.api.TaskDetail
import app.score.companion.core.api.TextPart
import app.score.companion.core.talk.Talk
import app.score.companion.model.ChatKey
import app.score.companion.model.Inside
import app.score.companion.model.Look
import app.score.companion.model.OLDER
import app.score.companion.model.Outcome
import app.score.companion.model.PageKind
import app.score.companion.model.Watched
import app.score.companion.ui.Nav
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import java.time.Instant

/** The screens of the mock-up, as Score would tell them. */
object MadeUpScreens {
    private const val WORK = "Compare the kettle with two others"
    private val said = listOf(
        "Opens the shop" to "18:33:00", "Types “kettle, 1 litre” into the search" to "18:34:00", "Opens the first one" to "18:35:00", "Opens the second one" to "18:36:00", "Reads the prices of the second one" to "18:37:00",
    )
    private fun at(time: String) = "2026-12-25T${time}Z"

    /** A page of a shop, drawn: no real one stands in the repository. */
    val shop: Bitmap by lazy { Bitmap.createBitmap(720, 450, Bitmap.Config.ARGB_8888).also(::draw) }
    private fun draw(it: Bitmap) {
        val canvas = Canvas(it)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        fun box(color: Int, x: Float, y: Float, wide: Float, high: Float) = canvas.drawRoundRect(x, y, x + wide, y + high, 6f, 6f, paint.apply { this.color = color })
        fun words(text: String, x: Float, y: Float, size: Float, color: Int = Color.rgb(30, 32, 40)) = canvas.drawText(text, x, y, paint.apply { this.color = color; textSize = size })
        canvas.drawColor(Color.WHITE)
        box(Color.rgb(226, 229, 236), 0f, 0f, 720f, 34f)
        box(Color.WHITE, 90f, 7f, 420f, 20f)
        words("kettles.example/steel-1-litre", 100f, 22f, 13f, Color.DKGRAY)
        words("Kettle House", 24f, 70f, 24f)
        for (n in 0..2) {
            val x = 24f + n * 228
            box(Color.rgb(238, 240, 245), x, 96f, 210f, 250f)
            box(listOf(Color.rgb(120, 144, 176), Color.rgb(192, 128, 96), Color.rgb(96, 160, 128))[n], x + 55, 120f, 100f, 110f)
            words(listOf("Steel, 1 litre", "Copper, 1 litre", "Green, 1 litre")[n], x + 14, 270f, 17f)
            words(listOf("$34.00", "$41.50", "$29.90")[n], x + 14, 300f, 20f)
            box(Color.rgb(40, 90, 200), x + 14, 312f, 90f, 24f)
        }
    }

    fun detail(
        state: String = "live", run: String? = "r", stopped: Boolean = false, why: String? = null, stop: ScreenDetail.Stop? = ScreenDetail.Stop("The photo for the start page"), steps: Int = said.size,
        chat: ScreenDetail.Chat? = ScreenDetail.Chat("r2", "m"), taskId: String? = null,
    ) = ScreenDetail(
        "designer", state, WORK.takeIf { run != null }, said[4].first.takeIf { run != null }, at("18:36:00"), stopped, why, run, WORK.takeIf { run != null }, 5L.takeIf { state == "live" }, 1440, 900,
        List(steps) { said[it % said.size].let { (words, time) -> ScreenDetail.Step(at(time), words, "browser") } }, chat.takeIf { run != null }, taskId, stop.takeIf { run != null },
    )

    val then: Instant = Instant.parse(at("19:38:00"))
    val live = Watched(detail(), at = then, mark = Watched.Mark.LIVE)
    /** With what was there at its time: a picture can be made only where Android is. */
    fun drawn(now: Watched) = if (now.at == null) now else now.copy(picture = shop)
    val all = Screens(
        listOf(ScreenRow("designer", "live", WORK, said[4].first)),
        listOf(ScreenRow("builder", "off", lastUsed = at("18:36:00")), ScreenRow("reviewer", "off", lastUsed = "2026-12-24T09:12:00Z"), ScreenRow("lead", "off")),
    )
    val inside = MadeUpYou.of { copy(screens = this@MadeUpScreens.all) }
    fun home(more: Int = 0) = inside.copy(home = inside.home!!.run { Home(main, waiting, working, results, screen = Home.Screen("designer", said[4].first, more)) })
    private val writing = Message("m", "designer", at("18:30:00"), true, listOf(TextPart("I look at the kettles now.")), screen = "designer")
    val inRoom = inside.copy(talks = mapOf(ChatKey("r2") to Talk().newest(Messages(listOf(writing), null, 5))))
    /** So much talk that the day is far above it. */
    val long = Talk().newest(Messages(List(40) { Message("n${40 - it}", "lead", at("18:30:00"), false, listOf(TextPart("Some words more.\n\n".repeat(20) + "This is line ${40 - it}."))) }, null, 5))
    val task = MadeUp.doing.run { TaskDetail(id, title, agentId, chatId, null, null, key = key, column = column, changedAt = changedAt, history = history, moves = moves, edits = edits, tookSec = tookSec, screen = "designer") }

    fun page(sheet: SheetKind? = null, isWide: Boolean = false, about: String = "designer\nr") = Nav(Tab.HOME, sheet = sheet, about = if (sheet == null) "" else about, screen = "designer", isWide = isWide)
}

private fun one(now: Watched, sheet: SheetKind? = null, isWide: Boolean = false, zooms: Boolean = false) = TaskScreen({ MadeUpScreens.page(sheet, isWide) }, MadeUpScreens.inside, { screens["designer"] = MadeUpScreens.drawn(now) }) {
    if (zooms) onNodeWithContentDescription("Live picture of", substring = true).performClick()
}
private fun list(inside: Inside = MadeUpScreens.inside, now: Watched = MadeUpScreens.live) = TaskScreen({ MadeUpYou.nav(PageKind.SCREENS) }, inside, { screens["designer"] = MadeUpScreens.drawn(now) })

/** Every state of the screens, for `ScreensTest`. */
val screenScreens: Map<String, TaskScreen> = MadeUpScreens.run {
    mapOf(
        "screens" to list(), "screens-none" to list(MadeUpYou.of { copy(screens = Screens(emptyList(), MadeUpScreens.all.rest)) }),
        "screens-person" to list(MadeUpYou.of { copy(screens = Screens(listOf(ScreenRow("designer", "person", why = "Somebody works on this screen.")), MadeUpScreens.all.rest)) }, Watched()),
        "screens-older-score" to list(MadeUpYou.of { copy(troubles = mapOf(Look.Screens to OLDER)) }),
        "you-older-score" to TaskScreen({ Nav(Tab.YOU) }, MadeUpYou.of { copy(troubles = mapOf(Look.Screens to OLDER)) }),
        "screen" to one(live), "screen-zoomed" to one(live, zooms = true), "screen-many" to one(live.copy(detail = detail(steps = 40))),
        "screen-late" to one(live.copy(mark = Watched.Mark.LATE)), "screen-metered" to one(live.copy(isMetered = true)), "screen-paused" to one(live.copy(isMetered = true, isPaused = true, mark = Watched.Mark.NONE)),
        "screen-reading" to one(Watched()), "screen-trouble" to one(Watched(trouble = "Score has no such screen any more.")),
        "screen-person" to one(Watched(detail("person", null, why = "Somebody works on this screen.", steps = 0))),
        "screen-web-stop" to one(live.copy(detail = detail(stop = null))), "screen-task" to one(live.copy(detail = detail(chat = null, taskId = "t3"))),
        "screen-stop" to one(live, SheetKind.STOP), "screen-stop-over" to one(live.copy(detail = detail(run = "other")), SheetKind.STOP),
        "screen-stop-person" to one(Watched(detail("person", null, why = "Somebody works on this screen.", steps = 0)), SheetKind.STOP), "screen-stop-unknown" to one(Watched(trouble = "Something went wrong in Score."), SheetKind.STOP),
        "screen-stopping" to one(live.copy(stopping = "r")), "screen-stop-again" to one(live.copy(stopping = "r", isSlowToStop = true)), "screen-stopped" to one(live.copy(detail = detail("off", null, stopped = true), mark = Watched.Mark.NONE, stoppedAt = then)),
        "screen-over" to one(live.copy(detail = detail("off", null), mark = Watched.Mark.NONE)),
        "wide" to one(live, isWide = true), "wide-stopped" to one(live.copy(detail = detail("off", null, stopped = true), mark = Watched.Mark.NONE, stoppedAt = then), isWide = true),
        "wide-metered" to one(live.copy(isMetered = true), isWide = true), "wide-stop" to one(live, SheetKind.STOP, isWide = true),
        "home-screen" to TaskScreen({ Nav() }, home(), { screens["designer"] = drawn(live) }), "home-screens" to TaskScreen({ Nav() }, home(more = 1), { screens["designer"] = drawn(live) }),
        "room-screen" to TaskScreen({ Nav(Tab.CHATS, ChatKey("r2")) }, inRoom),
        "task-screen" to TaskScreen({ Nav(Tab.TASKS, task = "t3") }, inside.copy(outcome = Outcome.Reading(task.id)).withTask(task)) { onNode(hasScrollToIndexAction()).performScrollToNode(hasText("Watch designer’s screen")) },
    )
}