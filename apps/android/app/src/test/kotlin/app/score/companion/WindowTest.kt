package app.score.companion

import android.Manifest.permission.HIDE_OVERLAY_WINDOWS
import android.app.Activity
import android.os.Build
import android.view.WindowManager.LayoutParams
import app.score.companion.core.keep.AppLock
import app.score.companion.core.keep.LinkRecord
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Vault
import app.score.companion.core.link.ApprovalKey
import app.score.companion.core.link.Signed
import app.score.companion.core.net.PhoneIdentity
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
        override fun link(): LinkRecord? = null
            override fun keep(record: LinkRecord) = Unit
            override fun identity(): PhoneIdentity? = null
            override fun newKeys(): Pair<PhoneIdentity, ApprovalKey?> = error("Not here")
            override suspend fun approve(title: String, bytes: ByteArray): Signed = error("Not here")
            override fun forget() = Unit
        }
        assertTrue(AppModel(slow).hidesDetails.value)
    }

    private companion object {
        val said = mutableListOf<Boolean>()
        var away = 0
    }
}
