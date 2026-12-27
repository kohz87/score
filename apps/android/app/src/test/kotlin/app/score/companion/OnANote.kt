package app.score.companion

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import app.score.companion.core.note.Spot
import app.score.companion.model.OpenNote
import app.score.companion.model.Page
import app.score.companion.model.PageKind
import app.score.companion.model.WrittenNote
import app.score.companion.ui.Nav
import app.score.companion.ui.Places
import app.score.companion.ui.ScoreLook
import app.score.companion.ui.Tab
import java.time.Duration
import kotlin.time.Duration.Companion.seconds
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A note's page with a made-up keyboard over the field's own InputConnection. Under it all is the real model over a made-up Score. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
abstract class OnANote {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    protected val pressed = Pressed()
    protected lateinit var one: WrittenNote
    protected lateinit var note: OpenNote

    private var nav by mutableStateOf<Nav?>(null)
    protected fun place(page: Page, letters: Float = 1f) {
        val isFirst = nav == null
        nav = Nav(Tab.YOU, page = page)
        if (isFirst) compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, letters)) { ScoreLook(false) { key(nav) { Places(MadeUpYou.inside, pressed, MadeUp.now, nav!!) } } }
        }
        compose.waitForIdle()
    }

    /** Another one each time, when a test opens several. */
    private var path = PATH
    private var opened = 0

    protected fun open(text: String, letters: Float = 1f, pictures: Map<Int, MadeUpScore.Picture> = emptyMap()) {
        if (opened++ > 0) path = "Inbox/Written $opened.md"
        pressed.here.score.notes[path] = pressed.here.score.Kept(text, pictures = pictures.toSortedMap())
        place(Page(PageKind.NOTE, path), letters)
        one = pressed.notes.saving.find(path)!!
        note = one.page!!
    }

    /** As long as Score needs to hear of it, on both clocks. */
    protected fun pass(seconds: Int) = repeat(seconds) { pressed.here.time += 1.seconds; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1)); compose.waitForIdle() }
    protected val inScore get() = pressed.here.score.note(path).text
    /** Somebody else writes there, and the phone hears of it. */
    protected fun elsewhere(text: String) { now { pressed.here.score.note(path).put(text, "builder"); pressed.notes.moved(path) }; pass(1) }

    protected fun <T> now(what: () -> T): T = compose.runOnIdle(what)
    private fun textView(view: View): View? = if (view.onCheckIsTextEditor()) view else (view as? ViewGroup)?.run { (0 until childCount).firstNotNullOfOrNull { textView(getChildAt(it)) } }
    protected fun editor(): View? = textView(compose.activity.window.decorView)
    protected fun keyboard0() = editor()!!.onCreateInputConnection(EditorInfo())!!
    protected fun keyboard(): InputConnection = now { keyboard0() }

    /** The caret at the ¦ of the text, and the keyboard there. */
    protected fun write(marked: String, letters: Float = 1f): InputConnection {
        open(marked.replace("¦", ""), letters)
        val at = marked.indexOf('¦')
        go(note.laid.pieces.indexOfLast { at >= it.from }) { at - note.laid.pieces[it].from }
        return keyboard()
    }

    /** Into the field of piece `n`. */
    protected fun go(n: Int, at: (Int) -> Int) { now { note.go = Spot(note.laid.ids[n], at(n)) }; compose.waitForIdle() }
    protected fun cell(n: Int, row: Int, column: Int) { now { note.go = Spot(note.laid.ids[n], Spot.END, row, column) }; compose.waitForIdle() }

    /** Sign by sign, each into the field that has the keyboard then, as a finger does it. */
    protected fun type(words: String) { for (sign in words) { now { checkNotNull(editor()) { "No field for '$sign'" }.onCreateInputConnection(EditorInfo())!!.commitText("$sign", 1) }; compose.waitForIdle() } }

    protected val field get() = note.field(note.writing!!)
    protected fun marked() = now { field.text.toString().let { it.substring(0, field.selection.start) + "¦" + it.substring(field.selection.start) } }

    protected companion object { const val PATH = "Inbox/Written.md" }
}
