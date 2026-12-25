package app.score.companion

import android.Manifest.permission.CAMERA
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import app.score.companion.core.net.Failure
import app.score.companion.core.net.Place
import app.score.companion.core.net.Why
import app.score.companion.core.talk.Letter
import app.score.companion.model.ChatKey
import app.score.companion.model.Connection
import app.score.companion.model.Inside
import app.score.companion.model.LinkStep
import app.score.companion.model.Stage
import app.score.companion.model.linkingEnded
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
        private val stages: Map<String, Pair<Stage, Inside>> = mapOf(
            "link" to (Stage.Linking(LinkStep.Ready()) to Inside()),
            "link-trouble" to (Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.CODE_OVER)))) to Inside()),
            "link-cant-sign" to (Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.CANT_SIGN, "HK")))) to Inside()),
            "link-no-answer" to (Stage.Linking(LinkStep.Ready(linkingEnded(Failure(Why.NO_ANSWER, "T")))) to Inside()),
            "link-reaching" to (Stage.Linking(LinkStep.Reaching) to Inside()),
            "link-number" to (Stage.Linking(LinkStep.Number("247 937", true)) to Inside()),
            "lock" to (Stage.Locked to Inside()),
            "removed" to (Stage.Removed to Inside()),
            "too-old" to (Stage.TooOld("This app is too old for your Score. Update the app, then try again.") to Inside()),
            "home-connecting" to (Stage.Inside to Inside()),
            "home-away" to (Stage.Inside to inside(Connection.Here(Place.OUTSIDE))),
            "home-not-reached" to (Stage.Inside to inside(Connection.NotReached(later, Failure(Why.NO_ANSWER, "C")))),
            "home-shut-out" to (Stage.Inside to inside(Connection.ShutOut)),
        )
        private val places: Map<String, () -> Nav> = mapOf(
            "home" to { Nav() }, "chats" to { Nav(Tab.CHATS) }, "tasks" to { Nav(Tab.TASKS) }, "me" to { Nav(Tab.YOU) },
            "bell" to { Nav(sheet = SheetKind.NEEDS) }, "quiet" to { Nav(Tab.YOU, sheet = SheetKind.QUIET) }, "lock-after" to { Nav(Tab.YOU, sheet = SheetKind.LOCK) },
            "unlink" to { Nav(Tab.YOU, sheet = SheetKind.UNLINK) },
            "room" to { Nav(Tab.CHATS, MadeUp.room) }, "room-waits" to { Nav(Tab.CHATS, MadeUp.room) }, "room-asks" to { Nav(Tab.CHATS, ChatKey("r2")) },
            "chat-empty" to { Nav(Tab.CHATS, ChatKey("c-builder")) },
            "add" to { Nav(sheet = SheetKind.ADD) }, "to" to { Nav(sheet = SheetKind.TO) }, "members" to { Nav(Tab.CHATS, MadeUp.room, SheetKind.MEMBERS) },
            "open-link" to { Nav(Tab.CHATS, MadeUp.room, SheetKind.LINK, "https://example.org/notes?part=2") }, "result" to { Nav(sheet = SheetKind.RESULT) },
            "picture" to { Nav(Tab.CHATS, MadeUp.room, SheetKind.PICTURE, "12\n1") },
        )
        private val waits = MadeUp.inside.copy(
            connection = Connection.NotReached(later, Failure(Why.NO_ANSWER, "C")),
            letters = listOf(MadeUp.letter, Letter("k2", "r1", "And tell reviewer.", MadeUp.letter.at + 1, refused = "This room was closed in Score.")),
        )
        private fun insideOf(name: String) = when (name) {
            "room-waits" -> waits
            "result" -> MadeUp.inside.copy(outcome = MadeUp.outcome)
            "room-asks" -> MadeUp.inside.copy(talks = MadeUp.inside.talks + (ChatKey("r2") to MadeUp.inside.talks.getValue(MadeUp.main)))
            else -> MadeUp.inside
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} dark={1} letters={2}")
        fun all(): List<Array<Any>> = (stages.keys + places.keys).flatMap {
            listOf(arrayOf<Any>(it, true, 1f), arrayOf<Any>(it, false, 1f), arrayOf<Any>(it, true, 1.5f), arrayOf<Any>(it, false, 1.5f))
        }
    }

    @Test
    fun `is drawn`() {
        shadowOf(compose.activity.application).grantPermissions(CAMERA)
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) {
                ScoreLook(isDark) {
                    val place = places[name]
                    if (place == null) stages.getValue(name).let { Everything(it.first, it.second, Pressed(), MadeUp.now) }
                    else Box(Modifier.background(colors.ground)) { Places(insideOf(name), Pressed(), MadeUp.now, place()) }
                }
            }
        }
        // Drawn by the view itself: a copy of the window's frame is now and then taken before there is one.
        val picture = compose.runOnIdle {
            val view = compose.activity.window.decorView
            Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
        }
        val colours = (0 until picture.height step 3).flatMap { y -> (0 until picture.width step 3).map { x -> picture.getPixel(x, y) } }.toSet()
        assertTrue("Nothing was drawn", colours.size > 3)
        val folder = System.getProperty("score.screenshots") ?: return
        File(folder).mkdirs()
        File(folder, "$name-${if (isDark) "dark" else "light"}${if (letters > 1) "-large" else ""}.png").outputStream().use {
            picture.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
}
