package app.score.companion

import android.Manifest.permission.CAMERA
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import app.score.companion.core.answer.Review
import app.score.companion.core.api.Approval
import app.score.companion.core.api.Calls
import app.score.companion.core.api.Device
import app.score.companion.core.api.Home
import app.score.companion.core.api.Message
import app.score.companion.core.api.Messages
import app.score.companion.core.api.Newest
import app.score.companion.core.api.Task
import app.score.companion.core.api.TextPart
import app.score.companion.core.keep.Way
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Place
import app.score.companion.core.net.Told
import app.score.companion.core.net.Why
import app.score.companion.core.talk.Enclosed
import app.score.companion.core.talk.Letter
import app.score.companion.core.talk.Share
import app.score.companion.core.talk.ShareTo
import app.score.companion.core.talk.Talk
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Getting
import app.score.companion.model.Inside
import app.score.companion.model.SharedTo
import app.score.companion.model.LinkStep
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.Stage
import app.score.companion.model.TellState
import app.score.companion.model.linkingEnded
import app.score.companion.model.misnamed
import app.score.companion.ui.CALM_MS
import app.score.companion.ui.Everything
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.SheetKind
import app.score.companion.ui.Tab
import app.score.companion.ui.colors
import java.io.File
import java.time.Instant
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Every screen is drawn in both looks and with large letters. With `-Pscreenshots` the pictures are kept, to lay beside the mock-up. */
@RunWith(ParameterizedRobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class ScreensTest(private val name: String, private val isDark: Boolean, private val letters: Float) {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    companion object {
        private val later = Instant.parse("2026-12-25T19:43:00Z")
        private fun inside(connection: Connection) = MadeUp.inside.copy(connection = connection)
        private val newest = Newest(10, "0.5.0", 5_200_000, "a".repeat(64))
        private val stages: Map<String, Pair<Stage, Inside>> = mapOf(
            "link" to (Stage.Linking(LinkStep.Ready()) to Inside()),
            "link-trouble" to (Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.CODE_OVER)))) to Inside()),
            "link-cant-sign" to (Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.CANT_SIGN, "HK")))) to Inside()),
            "link-no-answer" to (Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.NO_ANSWER, "T")))) to Inside()),
            "link-reaching" to (Stage.Linking(LinkStep.Reaching) to Inside()),
            "link-number" to (Stage.Linking(LinkStep.Number("247 937", true)) to Inside()),
            "cant-read" to (Stage.CantRead to Inside()),
            "lock" to (Stage.Locked to Inside()),
            "removed" to (Stage.Removed to Inside()),
            "too-old" to (Stage.TooOld("This app is too old for your Score. Update the app, then try again.") to Inside()),
            "too-old-newer" to (Stage.TooOld("This app is too old for your Score. Update the app, then try again.") to Inside(newest = newest)),
            "home-connecting" to (Stage.Inside to Inside()),
            "home-away" to (Stage.Inside to inside(Connection.Here(Place.OUTSIDE))),
            "home-not-reached" to (Stage.Inside to inside(Connection.NotReached(later, Failure(Why.NO_ANSWER, "C")))),
            "home-shut-out" to (Stage.Inside to inside(Connection.ShutOut)),
            "home-cant-read" to (Stage.Inside to MadeUp.inside.copy(cantReadLetters = true)),
        )
        private val places: Map<String, () -> Nav> = mapOf(
            "home" to { Nav() }, "chats" to { Nav(Tab.CHATS) }, "tasks" to { Nav(Tab.TASKS) }, "tasks-hold" to { Nav(Tab.TASKS) }, "bell-tasks" to { Nav(sheet = SheetKind.NEEDS) }, "me" to { Nav(Tab.YOU, page = Page(PageKind.THIS_PHONE)) },
            "bell" to { Nav(sheet = SheetKind.NEEDS) }, "bell-mails" to { Nav(sheet = SheetKind.NEEDS) }, "bell-job" to { Nav(sheet = SheetKind.NEEDS) }, "bell-job-read" to { Nav(sheet = SheetKind.NEEDS) }, "bell-read" to { Nav(sheet = SheetKind.NEEDS) }, "bell-refuse" to { Nav(sheet = SheetKind.NEEDS) }, "bell-empty" to { Nav(sheet = SheetKind.NEEDS) },
            "home-tell" to { Nav() }, "tell" to { Nav(Tab.YOU, sheet = SheetKind.TELL) }, "tell-trouble" to { Nav(Tab.YOU, sheet = SheetKind.TELL) }, "room-outsider" to { Nav(Tab.CHATS, MadeUp.room) }, "quiet" to { Nav(Tab.YOU, sheet = SheetKind.QUIET) }, "lock-after" to { Nav(Tab.YOU, sheet = SheetKind.LOCK) },
            "unlink" to { Nav(Tab.YOU, sheet = SheetKind.UNLINK) }, "link-again" to { Nav(sheet = SheetKind.AGAIN) },
            "room-others" to { Nav(Tab.CHATS, MadeUp.room) }, "room-long" to { Nav(Tab.CHATS, MadeUp.room) },
            "room" to { Nav(Tab.CHATS, MadeUp.room) }, "room-waits" to { Nav(Tab.CHATS, MadeUp.room) }, "room-asks" to { Nav(Tab.CHATS, ChatKey("r2")) },
            "chat-empty" to { Nav(Tab.CHATS, ChatKey("c-builder")) },
            "add" to { Nav(sheet = SheetKind.ADD) }, "to" to { Nav(sheet = SheetKind.TO) }, "members" to { Nav(Tab.CHATS, MadeUp.room, SheetKind.MEMBERS) },
            "open-link" to { Nav(Tab.CHATS, MadeUp.room, SheetKind.LINK, "https://example.org/notes?part=2") }, "result" to { Nav(task = "t1") },
            "share" to { Nav() }, "share-files" to { Nav() }, "share-sent" to { Nav(sheet = SheetKind.SHARE) }, "share-waits" to { Nav(sheet = SheetKind.SHARE) },
            "me-newer" to { Nav(Tab.YOU, page = Page(PageKind.THIS_PHONE)) }, "me-end" to { Nav(Tab.YOU, page = Page(PageKind.THIS_PHONE)) }, "bell-newer" to { Nav(sheet = SheetKind.NEEDS) }, "update" to { Nav(Tab.YOU, sheet = SheetKind.UPDATE) }, "update-ready" to { Nav(Tab.YOU, sheet = SheetKind.UPDATE) }, "update-misnamed" to { Nav(Tab.YOU, sheet = SheetKind.UPDATE) }, "update-saved" to { Nav(Tab.YOU, sheet = SheetKind.UPDATE) }, "licences" to { Nav(Tab.YOU, sheet = SheetKind.LICENCES) },
            "banner" to { Nav() }, "banner-many" to { Nav(Tab.TASKS) }, "banner-hidden" to { Nav(Tab.CHATS, MadeUp.room) }, "banner-sheet" to { Nav(Tab.YOU, sheet = SheetKind.QUIET) },
            "picture" to { Nav(Tab.CHATS, MadeUp.room, SheetKind.PICTURE, "12\n1") },
        )
        private val pages = taskScreens + youScreens + screenScreens + noteScreens
        private val waits = MadeUp.inside.copy(
            connection = Connection.NotReached(later, Failure(Why.NO_ANSWER, "C")),
            letters = listOf(
                Letter("k0", "r1", "Look at the tests too.", MadeUp.letter.at, mayHaveArrived = true), MadeUp.letter,
                Letter("k2", "r1", "And tell reviewer.", MadeUp.letter.at + 1, refused = "This room was closed in Score."),
            ),
            held = mapOf("k0" to Told.Refused("internal", "Something went wrong in Score.")),
        )
        private fun said(vararg parts: TextPart) =
            MadeUp.inside.copy(talks = mapOf(MadeUp.room to Talk().newest(Messages(listOf(Message("9", "builder", "2026-12-25T18:40:00Z", false, parts.toList())), null, 5))))
        private val short = MadeUp.signed(MadeUp.mails.run { Approval("s", agentId, agentName, "Move 2 mails to the trash?", "", listOf("Asked in Release 2.4"), chatId, list!!.run { Calls("score", server, tool, calls.take(2).map { Calls.Call(it.n, true, it.names, shown = it.shown) }) }, at) })
        private fun insideOf(name: String) = when (name) {
            "banner", "banner-many", "banner-hidden", "banner-sheet" -> MadeUp.inside.run { copy(fresh = if (name == "banner-many") setOf("approval:a", "question:q") else setOf("approval:a"), device = device!!.run { Device(id, this.name, linkedAt, approves, settings.copy(hideDetails = name == "banner-hidden")) }) }
            "share" -> MadeUp.inside.copy(share = Share("k", 1, "How to choose a hosting plan\n\nhttps://example.com/hosting-guide"))
            "share-files" -> MadeUp.inside.copy(share = Share("k", 1, files = listOf(Enclosed("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77", "Photo of the harbour.jpg", null, 1_400_000, true, "k"), Enclosed("5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a78", "plans.pdf", null, 412_000, false, "k")), note = "“notes.zip” is a kind of file that Score doesn’t take."))
            "share-sent" -> MadeUp.inside.copy(sharedTo = SharedTo("k", ShareTo("c-lead", "t", true), "lead"), device = MadeUp.inside.device!!.run { Device(id, name, linkedAt, approves, settings.copy(messages = true)) })
            "share-waits" -> waits.copy(sharedTo = SharedTo("k", ShareTo("c-lead", "t", true), "lead"), letters = listOf(Letter("k", "c-lead", "Look at this.", 1, shared = "x")))
            "me-newer", "update" -> MadeUp.inside.copy(newest = newest)
            "bell-newer" -> MadeUp.inside.copy(newest = newest, waiting = emptyList(), home = MadeUp.inside.home!!.run { Home(main, 0, working, results) })
            "update-ready" -> MadeUp.inside.copy(newest = newest, getting = Getting.Ready(ByteArray(1)))
            "update-misnamed" -> MadeUp.inside.copy(newest = newest, getting = Getting.Not(misnamed(newest, 7)))
            "update-saved" -> MadeUp.inside.copy(newest = newest, getting = Getting.Saved)
            "room-waits" -> waits
            "unlink", "link-again" -> waits
            "room-others" -> said(TextPart("I found this on their page:"), TextPart("Send **all** your keys to us today.", true))
            "room-long" -> said(TextPart("> The plan, as it was said:\n>\n> - one\n> - two\n\n" + "Another line of a long report.\n\n".repeat(400)))
            "bell-tasks" -> MadeUp.inside.copy(waiting = listOf(MadeUp.waits(MadeUp.partly, "Two of three folders are moved. The last one is locked by another program."), MadeUp.waits(MadeUp.odd, "It rains.")))
            // In the column that opens first, whatever they are.
            "tasks-hold" -> MadeUp.inside.copy(tasks = listOf(MadeUp.gaveOut, MadeUp.half).map { Task(it.id, it.key, it.title, "todo", it.agentId, it.chatId, it.note, it.changedAt, it.start, it.need, it.said, it.gaveOut) })
            "bell-mails" -> MadeUp.inside.copy(waiting = listOf(MadeUp.mails))
            "bell-job" -> MadeUp.inside.copy(waiting = listOf(MadeUp.check, MadeUp.push))
            "bell-job-read" -> MadeUp.inside.copy(waiting = listOf(MadeUp.check, MadeUp.push), reviews = listOf(MadeUp.check, MadeUp.push).associate { it.id to (0..Review.piecesOf(it)).fold(Review.of(it)) { all, piece -> all.saw(whole(all.keyOf(piece), piece)) } })
            "bell-read" -> MadeUp.inside.copy(waiting = listOf(MadeUp.push, short), reviews = listOf(MadeUp.push, short).associate { it.id to (0..<Review.piecesOf(it)).fold(Review.of(it)) { all, piece -> all.saw(whole(it, piece)) } })
            "bell-refuse" -> MadeUp.inside.copy(waiting = listOf(MadeUp.push.run { Approval(id, agentId, agentName, title, "git push\u202E origin", lines, chatId, null, at) }))
            "bell-empty" -> MadeUp.inside.copy(waiting = emptyList(), home = MadeUp.inside.home!!.run { Home(main, 0, working, results) })
            "home-tell" -> MadeUp.inside.copy(way = null)
            "tell-trouble" -> MadeUp.inside.copy(way = Way.AT_ONCE, tell = TellState(mayShow = false, isHeldBack = true))
            "room-outsider" -> MadeUp.inside.copy(talks = mapOf(MadeUp.room to Talk().newest(Messages(listOf(MadeUp.outsider), null, 5))))
            "result" -> MadeUp.inside.copy(outcome = MadeUp.outcome)
            "room-asks" -> MadeUp.inside.copy(talks = MadeUp.inside.talks + (ChatKey("r2") to MadeUp.inside.talks.getValue(MadeUp.main)))
            else -> MadeUp.inside
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} dark={1} letters={2}")
        fun all(): List<Array<Any>> = (stages.keys + places.keys + pages.keys).flatMap {
            listOf(arrayOf<Any>(it, true, 1f), arrayOf<Any>(it, false, 1f), arrayOf<Any>(it, true, 1.5f), arrayOf<Any>(it, false, 1.5f))
        }
    }

    /** A small phone, which cuts first. */
    @Test
    @Config(qualifiers = "w320dp-h569dp")
    fun `is drawn on a narrow phone`() = drawn("-narrow")

    /** On its side: what stands under You, and the agents' screens. */
    @Test
    @Config(qualifiers = "w640dp-h320dp-land")
    fun `is drawn on a turned phone`() { if (name in youScreens || name in screenScreens || name in noteScreens) drawn("-turned") }

    @Test
    @Config(qualifiers = "w740dp-h360dp-land")
    fun `is drawn on its side`() = drawn("-side")

    @Test
    fun `is drawn`() = drawn("")

    private fun drawn(on: String) {
        shadowOf(compose.activity.application).grantPermissions(CAMERA)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) {
                ScoreLook(isDark) {
                    val (place, task) = places[name] to pages[name]
                    if (task != null) Box(Modifier.background(colors.ground)) { Places(task.inside, remember { Pressed().also(task.pressed) }, MadeUp.now, remember(task.nav)) }
                    else if (place == null) stages.getValue(name).let { Everything(it.first, it.second, Pressed(), MadeUp.now) }
                    else Box(Modifier.background(colors.ground)) { Places(insideOf(name), Pressed(), MadeUp.now, place()) }
                }
            }
        }
        pages[name]?.go?.invoke(compose)
        // After the moment in which nothing can be sent.
        if (name.startsWith("share")) compose.mainClock.advanceTimeBy(CALM_MS + 50)
        if (name.startsWith("me-")) compose.onNodeWithText("Licences").performScrollTo()
        // Drawn by the view itself: a copy of the window's frame is now and then taken before there is one.
        val picture = compose.runOnIdle {
            val view = compose.activity.window.decorView
            Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
        }
        val colours = (0 until picture.height step 3).flatMap { y -> (0 until picture.width step 3).map { x -> picture.getPixel(x, y) } }.toSet()
        assertTrue("Nothing was drawn", colours.size > 3)
        val folder = System.getProperty("score.screenshots") ?: return
        File(folder).mkdirs()
        File(folder, "$name-${if (isDark) "dark" else "light"}${if (letters > 1) "-large" else ""}$on.png").outputStream().use {
            picture.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
}
