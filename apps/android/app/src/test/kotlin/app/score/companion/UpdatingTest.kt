package app.score.companion

import android.content.pm.PackageInfo
import android.content.pm.Signature
import android.content.pm.SigningInfo
import app.score.companion.core.AppBuild
import app.score.companion.core.net.Attempt
import app.score.companion.keys.isNext
import app.score.companion.keys.isOwnApp
import app.score.companion.model.Getting
import app.score.companion.model.Stage
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A newer app comes from Score alone, is looked at before it leaves the app's memory, and goes where the person says. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class UpdatingTest : MadeUpLive() {
    private val file = ByteArray(5_000) { it.toByte() }
    private val next = AppBuild.number + 1
    private fun sha(of: ByteArray) = MessageDigest.getInstance("SHA-256").digest(of).joinToString("") { "%02x".format(it) }
    private fun hello(build: Int = next, update: String = "null") =
        ok("""{"api":1,"update":$update,"phone":{"id":"$id","name":"x","approves":true},"seq":$seq,"epoch":"e","newest":{"build":$build,"version":"0.2.0","size":${file.size},"sha256":"${sha(file)}"}}""")
    private fun gives(bytes: ByteArray) = Attempt.Answer(200, false, "", bytes)

    @Test
    fun `it is shown when it is newer, comes at a press, and is saved whole`() = test {
        says = { if (it.path.endsWith("/hello")) hello() else if (it.path.endsWith("/update")) gives(file) else null }
        phone.isOwn = { bytes, build -> bytes.contentEquals(file) && build == next }
        val model = start()
        val newest = checkNotNull(model.inside.value.newest)
        asksOf(60_000)
        // Nothing comes by itself.
        assertTrue(asked.none { it.second.endsWith("/update") } && model.inside.value.getting == null)
        model.updating.get(newest)
        model.updating.get(newest)
        runCurrent()
        assertEquals(1, asked.count { it.second.endsWith("/update") })
        assertEquals(Getting.Ready, model.inside.value.getting)
        model.updating.save { throw IOException("full") }
        runCurrent()
        assertTrue(model.inside.value.getting is Getting.Not)
        val to = ByteArrayOutputStream()
        model.updating.save { to }
        runCurrent()
        assertEquals(Getting.Saved, model.inside.value.getting)
        assertArrayEquals(file, to.toByteArray())
    }

    @Test
    fun `another file, and one that isn't this app's, are thrown away and can't be saved`() = test {
        var bytes = file.copyOf().also { it[9] = 1 }
        says = { if (it.path.endsWith("/hello")) hello() else if (it.path.endsWith("/update")) gives(bytes) else null }
        phone.isOwn = { _, _ -> true }
        val model = start()
        val newest = checkNotNull(model.inside.value.newest)
        fun refused() {
            model.updating.get(newest)
            clock.scheduler.runCurrent()
            assertTrue(model.inside.value.getting is Getting.Not)
            var opened = 0
            model.updating.save { opened += 1; ByteArrayOutputStream() }
            clock.scheduler.runCurrent()
            assertEquals(0, opened)
        }
        refused()
        bytes = file
        phone.isOwn = { _, _ -> false }
        refused()
    }

    @Test
    fun `the same app and an older one are none`() = test {
        says = { if (it.path.endsWith("/hello")) hello(AppBuild.number) else null }
        assertNull(start().inside.value.newest)
    }

    @Test
    fun `an app that is too old still finds the newer one`() = test {
        says = { if (it.path.endsWith("/hello")) hello(update = "\"This app is too old for your Score. Update the app, then try again.\"") else if (it.path.endsWith("/update")) gives(file) else Attempt.Answer(426, true, """{"error":{"code":"too_old","message":"x"}}""") }
        phone.isOwn = { _, _ -> true }
        val model = start()
        assertTrue(model.stage.value is Stage.TooOld)
        model.updating.get(checkNotNull(model.inside.value.newest))
        runCurrent()
        assertEquals(Getting.Ready, model.inside.value.getting)
    }

    @Test
    fun `an answer that comes after the phone was unlinked says nothing of the next Score`() = test {
        val waits = kotlinx.coroutines.CompletableDeferred<Unit>()
        var hellos = 0
        says = {
            if (!it.path.endsWith("/hello")) null
            else { if (++hellos > 1) waits.await(); hello(update = "\"This app is too old for your Score.\"") }
        }
        val model = start()
        assertTrue(model.stage.value is Stage.TooOld)
        model.linkAgain()
        runCurrent()
        waits.complete(Unit)
        asksOf(5_000)
        assertNull(model.inside.value.newest)
    }

    @Test
    fun `the bell tells of each app once, also after another start`() = test {
        says = { if (it.path.endsWith("/hello")) hello() else null }
        val model = start()
        assertEquals(0, model.inside.value.toldOfApp)
        model.toldOfApp(next)
        runCurrent()
        model.leftScreen()
        assertEquals(next, start().inside.value.toldOfApp)
        assertEquals(next, phone.link()?.toldOfApp)
    }

    private fun app(name: String, build: Long, vararg signers: String?) = PackageInfo().apply {
        packageName = name
        longVersionCode = build
        signingInfo = SigningInfo().also { info -> shadowOf(info).setSignatures(signers.map { Signature(it) }.toTypedArray()) }
    }

    @Test
    fun `only this app, with the number that Score said, a higher one, and signed by the same`() {
        val own = app("app.score.companion", 1, "aa")
        assertTrue(isNext(own, app("app.score.companion", 2, "aa"), 2))
        for ((why, other) in mapOf(
            "another name" to app("app.score.companian", 2, "aa"), "another number" to app("app.score.companion", 3, "aa"),
            "another key" to app("app.score.companion", 2, "bb"), "one more key" to app("app.score.companion", 2, "aa", "bb"), "no key" to app("app.score.companion", 2),
            "nothing said of keys" to app("app.score.companion", 2, "aa").apply { signingInfo = null },
        )) assertFalse(why, isNext(own, other, 2))
        assertFalse("the same number", isNext(own, app("app.score.companion", 1, "aa"), 1))
        assertFalse("no key on either", isNext(app("app.score.companion", 1), app("app.score.companion", 2), 2))
    }

    @Test
    fun `what Android can't read is none, and nothing of it stays on the disk`() {
        val context = RuntimeEnvironment.getApplication()
        assertFalse(context.isOwnApp(file, next))
        assertTrue(context.noBackupFilesDir.walk().none(File::isFile))
    }
}
