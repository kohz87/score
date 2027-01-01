package app.score.companion

import android.content.pm.PackageInfo
import android.content.pm.PackageManager.GET_SIGNATURES
import android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES
import android.content.pm.Signature
import android.content.pm.SigningInfo
import app.score.companion.core.AppBuild
import app.score.companion.core.net.Attempt
import app.score.companion.keys.lookedAt
import app.score.companion.keys.looksAt
import app.score.companion.keys.signerOf
import app.score.companion.model.Getting
import app.score.companion.model.Looked
import app.score.companion.model.Stage
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.coroutines.ExperimentalCoroutinesApi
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
        phone.looks = { bytes, build -> if (bytes.contentEquals(file) && build == next) Looked.Own else Looked.Strange }
        val model = start()
        val newest = checkNotNull(model.inside.value.newest)
        asksOf(60_000)
        // Nothing comes by itself.
        assertTrue(asked.none { it.second.endsWith("/update") } && model.inside.value.getting == null)
        model.updating.get(newest)
        model.updating.get(newest)
        runCurrent()
        assertEquals(1, asked.count { it.second.endsWith("/update") })
        assertTrue(model.inside.value.getting is Getting.Ready)
        model.updating.save(newest) { throw IOException("full") }
        runCurrent()
        assertTrue(model.inside.value.getting is Getting.Not)
        val to = ByteArrayOutputStream()
        model.updating.save(newest) { to }
        runCurrent()
        assertEquals(Getting.Saved, model.inside.value.getting)
        assertArrayEquals(file, to.toByteArray())
    }

    @Test
    fun `another file, and one that isn't this app's, are thrown away and can't be saved`() = test {
        var bytes = file.copyOf().also { it[9] = 1 }
        says = { if (it.path.endsWith("/hello")) hello() else if (it.path.endsWith("/update")) gives(bytes) else null }
        phone.looks = { _, _ -> Looked.Own }
        val model = start()
        val newest = checkNotNull(model.inside.value.newest)
        fun refused() {
            model.updating.get(newest)
            clock.scheduler.runCurrent()
            assertTrue(model.inside.value.getting is Getting.Not)
            var opened = 0
            model.updating.save(newest) { opened += 1; ByteArrayOutputStream() }
            clock.scheduler.runCurrent()
            assertEquals(0, opened)
        }
        refused()
        bytes = file
        phone.looks = { _, _ -> Looked.Strange }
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
        phone.looks = { _, _ -> Looked.Own }
        val model = start()
        assertTrue(model.stage.value is Stage.TooOld)
        model.updating.get(checkNotNull(model.inside.value.newest))
        runCurrent()
        assertTrue(model.inside.value.getting is Getting.Ready)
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
        assertEquals(Looked.Own, lookedAt(own, app("app.score.companion", 2, "aa"), 2))
        for ((why, other) in mapOf(
            "another name" to app("app.score.companian", 2, "aa"), "another key" to app("app.score.companion", 2, "bb"),
            "one more key" to app("app.score.companion", 2, "aa", "bb"), "no key" to app("app.score.companion", 2),
            "nothing said of keys" to app("app.score.companion", 2, "aa").apply { signingInfo = null },
            // Whose it is counts before its number.
            "another key and number" to app("app.score.companion", 3, "bb"),
        )) assertEquals(why, Looked.Strange, lookedAt(own, other, 2))
        assertEquals("another number", Looked.Numbered(3), lookedAt(own, app("app.score.companion", 3, "aa"), 2))
        assertEquals("the same number", Looked.Numbered(1), lookedAt(own, app("app.score.companion", 1, "aa"), 1))
        assertEquals("no key on either", Looked.Strange, lookedAt(app("app.score.companion", 1), app("app.score.companion", 2), 2))
        // Of several all, whatever their order.
        val both = app("app.score.companion", 1, "aa", "bb")
        assertEquals(Looked.Own, lookedAt(both, app("app.score.companion", 2, "bb", "aa"), 2))
        for (some in listOf(arrayOf("aa"), arrayOf("aa", "cc"))) assertEquals(Looked.Strange, lookedAt(both, app("app.score.companion", 2, *some), 2))
    }

    /** Score offers an app that it fetched only to one that the same key signed (decision 282). */
    @Test
    fun `the app says by which one key it was signed, and nothing when that isn't clear`() {
        assertEquals(sha(byteArrayOf(0xaa.toByte())), signerOf(app("app.score.companion", 1, "aa")))
        for (unclear in listOf(app("x", 1), app("x", 1, "aa", "bb"), app("x", 1, "aa").apply { signingInfo = null })) assertNull(signerOf(unclear))
    }

    /** Score reads this file in the signed app and never the manifest, so the two must agree. */
    @Test
    fun `what the app says to Score of itself is what it is`() {
        val said = RuntimeEnvironment.getApplication().assets.open("score-app.json").use { it.readBytes().decodeToString() }
        val needs = checkNotNull(Regex(""""needs":([1-9][0-9]*)\}$""").find(said)).groupValues[1]
        assertEquals("""{"app":"${BuildConfig.APPLICATION_ID}","build":${BuildConfig.VERSION_CODE},"version":"${BuildConfig.VERSION_NAME}","needs":$needs}""", said)
    }

    /** What `getPackageArchiveInfo` of each Android needs before it looks for the signer (AOSP; 17 read in its own code, 16 unknown and taken for the worst). */
    @Suppress("DEPRECATION")
    private val asks: Map<Int, (Int) -> Boolean> = run {
        val old = { flags: Int -> flags and GET_SIGNATURES != 0 }
        val either = { flags: Int -> flags and (GET_SIGNATURES or GET_SIGNING_CERTIFICATES) != 0 }
        mapOf(29 to old, 30 to either, 31 to either, 32 to either, 33 to old, 34 to either, 35 to either, 36 to old, 37 to either)
    }

    @Test
    fun `on every Android that the app runs on, a newer app of the same hands is known, and one of others isn't`() {
        val context = RuntimeEnvironment.getApplication()
        val name = context.packageName
        val own = checkNotNull(shadowOf(context.packageManager).getInternalMutablePackageInfo(name))
        own.signingInfo = app(name, 1, "aa").signingInfo
        own.longVersionCode = 1
        assertEquals((context.applicationInfo.minSdkVersion.takeIf { it > 1 } ?: 29)..37, asks.keys.min()..asks.keys.max())
        for ((android, looks) in asks) for ((signer, want) in listOf("aa" to Looked.Own, "bb" to Looked.Strange)) {
            val said = context.looksAt(file, 2) { path, flags ->
                assertArrayEquals(file, File(path).readBytes())
                // It says who signed only when it looked, and in the new place only when that was asked for.
                app(name, 2, signer).apply { if (!looks(flags) || flags and GET_SIGNING_CERTIFICATES == 0) signingInfo = null }
            }
            assertEquals("Android with API $android, signed by $signer", want, said)
        }
    }

    @Test
    fun `what Android can't read is none, and nothing of it stays on the disk`() {
        val context = RuntimeEnvironment.getApplication()
        assertEquals(Looked.Strange, context.looksAt(file, next))
        assertTrue(context.noBackupFilesDir.walk().none(File::isFile))
    }

    @Test
    fun `when Score has another app meanwhile, that one begins anew and is never saved under the other's name`() = test {
        var build = next
        says = { if (it.path.endsWith("/hello")) hello(build) else if (it.path.endsWith("/update")) gives(file) else null }
        phone.looks = { _, _ -> Looked.Own }
        val model = start()
        fun newest() = checkNotNull(model.inside.value.newest)
        fun reads() { model.leftScreen(); clock.scheduler.advanceTimeBy(20_000); model.cameToScreen(); clock.scheduler.runCurrent() }
        val first = newest()
        model.updating.get(first)
        runCurrent()
        // The same again changes nothing.
        reads()
        assertTrue(model.inside.value.getting is Getting.Ready)
        build += 1
        reads()
        assertEquals(build to null, newest().build to model.inside.value.getting)
        // Android's picker was open for the first one.
        var opened = 0
        model.updating.save(first) { opened += 1; ByteArrayOutputStream() }
        runCurrent()
        assertTrue(opened == 0 && model.inside.value.getting is Getting.Not)
        model.updating.get(newest())
        runCurrent()
        val to = ByteArrayOutputStream()
        model.updating.save(newest()) { to }
        runCurrent()
        assertEquals(Getting.Saved to file.size, model.inside.value.getting to to.size())
        // Once saved it can be got again, and so can the one after it.
        model.updating.get(newest())
        runCurrent()
        assertTrue(model.inside.value.getting is Getting.Ready)
        build += 1
        reads()
        assertNull(model.inside.value.getting)
    }

    @Test
    fun `whatever Score has next and whenever, what is saved is the app whose name was shown`() = repeat(80) { round ->
        val random = kotlin.random.Random(20261226L + round)
        test {
            var build = next
            fun fileOf(build: Int) = ByteArray(500) { (it * build).toByte() }
            says = { ask ->
                val now = build
                when {
                    ask.path.endsWith("/hello") -> ok("""{"api":1,"update":null,"phone":{"id":"$id","name":"x","approves":true},"seq":$seq,"epoch":"e","newest":{"build":$now,"version":"0.2.$now","size":500,"sha256":"${sha(fileOf(now))}"}}""")
                    ask.path.endsWith("/update") -> { kotlinx.coroutines.delay(random.nextLong(3_000)); gives(fileOf(now)) }
                    else -> null
                }
            }
            phone.looks = { bytes, said -> if (bytes.contentEquals(fileOf(said))) Looked.Own else Looked.Strange }
            val model = start()
            // What the person saw when they pressed: the screen may be behind.
            var shown = checkNotNull(model.inside.value.newest)
            var saved = 0
            repeat(30) {
                when (random.nextInt(5)) {
                    0 -> build = next + random.nextInt(3)
                    1 -> { model.leftScreen(); advanceTimeBy(11_000); model.cameToScreen() }
                    2 -> shown = checkNotNull(model.inside.value.newest)
                    3 -> model.updating.get(shown)
                    else -> {
                        val (name, to) = shown to ByteArrayOutputStream()
                        model.updating.save(name) { to }
                        runCurrent()
                        if (to.size() > 0) { saved += 1; assertArrayEquals("Round $round", fileOf(name.build), to.toByteArray()) }
                    }
                }
                advanceTimeBy(random.nextLong(2_500))
                runCurrent()
            }
            all += saved
        }
        if (round == 79) assertTrue("$all", all > 40)
    }
    private var all = 0

    @Test
    fun `one that is still on its way when Score has another says nothing of that one, and doesn't hold it up`() = test {
        var build = next
        val waits = kotlinx.coroutines.CompletableDeferred<Unit>()
        var updates = 0
        says = {
            if (it.path.endsWith("/hello")) hello(build)
            else if (it.path.endsWith("/update")) { if (++updates == 1) waits.await(); gives(file) } else null
        }
        phone.looks = { _, _ -> Looked.Own }
        val model = start()
        val first = checkNotNull(model.inside.value.newest)
        model.updating.get(first)
        runCurrent()
        assertEquals(Getting.Coming, model.inside.value.getting)
        build += 1
        model.leftScreen()
        advanceTimeBy(20_000)
        model.cameToScreen()
        runCurrent()
        assertNull(model.inside.value.getting)
        // A press that was meant for the first.
        model.updating.get(first)
        runCurrent()
        assertEquals(1 to null, updates to model.inside.value.getting)
        model.updating.get(checkNotNull(model.inside.value.newest))
        runCurrent()
        assertTrue(updates == 2 && model.inside.value.getting is Getting.Ready)
        waits.complete(Unit)
        runCurrent()
        assertTrue(model.inside.value.getting is Getting.Ready)
    }

    @Test
    fun `a wrong number in the file's name is called that, and not a stranger's app`() = test {
        says = { if (it.path.endsWith("/hello")) hello() else if (it.path.endsWith("/update")) gives(file) else null }
        phone.looks = { _, _ -> Looked.Numbered(7) }
        val model = start()
        model.updating.get(checkNotNull(model.inside.value.newest))
        runCurrent()
        val said = (model.inside.value.getting as Getting.Not).sentence
        assertTrue(said, "number $next in its name" in said && "has number 7" in said && "score-0.2.0-7.apk" in said && "whoever made" !in said)
        assertNull(model.inside.value.getting?.file)
    }
}
