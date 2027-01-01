package app.score.companion

import android.Manifest.permission.HIDE_OVERLAY_WINDOWS
import android.app.Activity
import android.os.Build
import android.os.Looper
import android.view.InputDevice
import android.view.MotionEvent
import android.view.MotionEvent.FLAG_WINDOW_IS_OBSCURED
import android.view.MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED
import android.view.MotionEvent.PointerCoords
import android.view.MotionEvent.PointerProperties
import android.view.View
import android.view.View.MeasureSpec
import android.view.WindowManager.LayoutParams
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.net.PhoneIdentity
import app.score.companion.core.screen.Spot
import app.score.companion.core.note.Drafts
import app.score.companion.core.talk.Outbox
import app.score.companion.model.AppModel
import app.score.companion.model.Phone
import java.io.File
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowActivity
import org.robolectric.util.ReflectionHelpers

/** What the app's one window asks of Android before anything is on it. */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [WindowTest.Recents::class])
class WindowTest {
    /** Robolectric doesn't know this call yet. */
    @Implements(Activity::class)
    class Recents : ShadowActivity() {
        @Implementation
        fun setRecentsScreenshotEnabled(isEnabled: Boolean) { said += isEnabled }

        /** Robolectric's own ends the activity. */
        @Implementation
        override fun moveTaskToBack(nonRoot: Boolean): Boolean { away += 1; return true }
    }

    /** Android gives this right to every app that names it. */
    @Before
    fun right() = shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(HIDE_OVERLAY_WINDOWS)

    private val real = Build.VERSION.SDK_INT

    @After
    fun back() {
        ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", real)
        said.clear()
        away = 0
    }

    private fun window() = Robolectric.buildActivity(MainActivity::class.java).create().get().window

    @Test
    fun `nothing of Score is in the list of recent apps from the first moment`() {
        window()
        assertTrue("$said", said.isNotEmpty() && said.none { it })
    }

    /** Even where the person has switched off that details are hidden. */
    @Test
    fun `while an agent's screen stands there, nothing of it is in the list of recent apps`() {
        val activity = Robolectric.buildActivity(MainActivity::class.java).create().start().get()
        val model = ReflectionHelpers.callInstanceMethod<AppModel>(activity, "getModel")
        shadowOf(Looper.getMainLooper()).idle()
        said.clear()
        model.watching.watch("x", "designer", Spot.CARD, isSeen = true)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(model.watching.isShowing.value)
        assertTrue("$said", said.none { it })
        model.watching.unwatch("x")
        assertFalse(model.watching.isShowing.value)
    }

    @Test
    fun `before Android 13 screenshots are off instead`() {
        ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", 32)
        assertEquals(LayoutParams.FLAG_SECURE, window().attributes.flags and LayoutParams.FLAG_SECURE)
    }

    /** Before Android 12 the system would end the app, and with it what is on its way. */
    @Test
    fun `Back on Home puts the app away and doesn't end it`() {
        ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", 30)
        val activity = Robolectric.buildActivity(MainActivity::class.java).create().start().get()
        activity.onBackPressedDispatcher.onBackPressed()
        assertFalse(activity.isFinishing)
        assertEquals(1, away)
    }

    @Test
    fun `no other app lies over it, and a covered button isn't pressed`() {
        val window = window()
        // SYSTEM_FLAG_HIDE_NON_SYSTEM_OVERLAY_WINDOWS, which setHideOverlayWindows(true) sets.
        val flags = ReflectionHelpers.getField<Int>(window.attributes, "privateFlags")
        assertEquals(1 shl 19, flags and (1 shl 19))
        assertTrue(window.decorView.filterTouchesWhenObscured)
    }

    private fun touch(activity: MainActivity, what: Int, flags: Int) =
        MotionEvent.obtain(0, 0, what, 1, arrayOf(PointerProperties().apply { id = 0 }), arrayOf(PointerCoords().apply { x = 50f; y = 50f }), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, flags)
            .let { activity.dispatchTouchEvent(it) }

    /** Android tells that something of another app lies somewhere over the window, though not under the finger. Before Android 12 it can't be kept away. */
    @Test
    fun `before Android 12 a window of another app that covers only a part of it stops every press, and the person hears why`() {
        for ((sdk, flags, stops) in listOf(Triple(30, FLAG_WINDOW_IS_PARTIALLY_OBSCURED, true), Triple(29, FLAG_WINDOW_IS_OBSCURED, true), Triple(30, 0, false))) {
            ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", sdk)
            val activity = Robolectric.buildActivity(MainActivity::class.java).create().start().get()
            var pressed = 0
            activity.setContentView(View(activity).apply { setOnTouchListener { _, _ -> pressed += 1; true } })
            activity.window.decorView.run { measure(MeasureSpec.makeMeasureSpec(500, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(500, MeasureSpec.EXACTLY)); layout(0, 0, 500, 500) }
            touch(activity, MotionEvent.ACTION_DOWN, flags)
            touch(activity, MotionEvent.ACTION_UP, flags)
            assertEquals("Android $sdk", if (stops) 0 else 2, pressed)
            val model = ReflectionHelpers.callInstanceMethod<AppModel>(activity, "getModel")
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(if (stops) "Another app shows something over Score. Close that, then press again." else null, model.inside.value.notice)
        }
    }

    @Test
    fun `before the store is read, details count as hidden`() {
        val slow = object : Phone {
            override val name = ""
            override val timezone = "UTC"
            override val hasScreenLock = true
            override val lock = AppLock { 0 }
            override fun now(): Instant = Instant.EPOCH
            private val folder = newFolder()
        override val vault = Vault(File(folder, "files"))
        override val outbox = Outbox(SealedFile(File(folder, "outbox"), NoSealer, 1_000), vault, { 0 }, Dispatchers.IO)
        override val drafts = Drafts(SealedFile(File(folder, "notes"), NoSealer, 9_000_000), Vault(File(folder, "note-files")), Dispatchers.IO)
        override fun link(): LinkRecord? = null
            override fun keep(record: LinkRecord) = Unit
            override fun identity(): PhoneIdentity? = null
            override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = error("Not here")
            override suspend fun approve(title: String, bytes: ByteArray, why: String): Signed = error("Not here")
            override fun forget() = Unit
        }
        assertTrue(AppModel(slow).hidesDetails.value)
    }

    private companion object {
        val said = mutableListOf<Boolean>()
        var away = 0
    }
}
