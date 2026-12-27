package app.score.companion

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import org.w3c.dom.Node

/** What docs/threats/android-app.md promises and a file can show: the finished manifest, and every line of the app's own code. */
class PromisesTest {
    private val app = File(checkNotNull(System.getProperty("score.app")))
    private val manifest = read(File(checkNotNull(System.getProperty("score.manifest"))))
    private fun read(file: File): Element =
        DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }.newDocumentBuilder().parse(file).documentElement
    private fun Element.all(tag: String): List<Element> = getElementsByTagName(tag).run { (0 until length).map { item(it) as Element } }
    private fun Element.android(name: String): String = getAttributeNS("http://schemas.android.com/apk/res/android", name)
    private val application = manifest.all("application").single()

    @Test
    fun `other apps can start the launcher and “Share to Score”, and nothing else`() {
        val parts = listOf("activity", "activity-alias", "service", "receiver", "provider").flatMap { manifest.all(it) }
        assertEquals(listOf("app.score.companion.MainActivity", "app.score.companion.share.ShareIn"), parts.filter { it.android("exported") != "false" }.map { it.android("name") })
        val filters = manifest.all("intent-filter").filter { (it.parentNode as Element).android("exported") != "false" }
        assertEquals(listOf("MAIN", "SEND", "SEND_MULTIPLE").map { "android.intent.action.$it" }, filters.flatMap { it.all("action") }.map { it.android("name") })
        assertEquals(listOf("LAUNCHER", "DEFAULT").map { "android.intent.category.$it" }, filters.flatMap { it.all("category") }.map { it.android("name") })
        // No deep links: a filter names kinds of files and never an address. No list of people to share with, for it would name chats outside the lock.
        for (data in filters.flatMap { it.all("data") }) assertEquals(1 to "mimeType", data.attributes.length to data.attributes.item(0).localName)
        assertTrue(manifest.all("meta-data").none { "shortcuts" in it.android("name") || "chooser" in it.android("name") })
    }

    @Test
    fun `the rights are these, and only the camera, the microphone and notifications are ever asked for`() {
        val rights = manifest.all("uses-permission").map { it.android("name").removePrefix("android.permission.") }.toSet()
        val own = setOf("INTERNET", "CAMERA", "RECORD_AUDIO", "USE_BIOMETRIC", "HIDE_OVERLAY_WINDOWS") +
            setOf("POST_NOTIFICATIONS", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_SPECIAL_USE", "RECEIVE_BOOT_COMPLETED", "ACCESS_NETWORK_STATE", "WAKE_LOCK")
        // The last one is the app's own name, which keeps other apps from sending to it.
        assertEquals(own, rights.filterNot { it.endsWith("DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION") }.toSet())
        val asked = sources().values.flatMap { Regex("Manifest\\.permission\\.(\\w+)").findAll(it).map { m -> m.groupValues[1] } }.toSet()
        assertEquals(setOf("CAMERA", "RECORD_AUDIO", "POST_NOTIFICATIONS"), asked)
    }

    /** A library's start-up would ask Google Play services for a font, and one more would let other programs call in. */
    @Test
    fun `nothing of a library starts with the app that speaks to Google`() {
        val starts = manifest.all("meta-data").map { it.android("name") }
        assertTrue(starts.toString(), starts.none { "emoji" in it || "profileinstaller" in it || "gms" in it || "firebase" in it })
    }

    @Test
    fun `nothing is backed up, nothing goes out in the clear, no authority is trusted`() {
        assertEquals("false", application.android("allowBackup"))
        assertEquals("false", application.android("usesCleartextTraffic"))
        assertEquals("@xml/nothing_leaves", application.android("dataExtractionRules"))
        assertEquals("", application.android("debuggable"))
        val network = read(File(app, "src/main/res/xml/network_security.xml"))
        assertEquals("false", network.all("base-config").single().getAttribute("cleartextTrafficPermitted"))
        val anchors = network.all("trust-anchors").single().childNodes
        assertTrue((0 until anchors.length).none { anchors.item(it).nodeType == Node.ELEMENT_NODE })
        assertTrue(network.all("domain-config").isEmpty() && network.all("debug-overrides").isEmpty())
        val rules = read(File(app, "src/main/res/xml/nothing_leaves.xml"))
        for (way in listOf("cloud-backup", "device-transfer"))
            assertEquals(setOf("root", "file", "database", "sharedpref", "external"), rules.all(way).single().all("exclude").map { it.getAttribute("domain") }.toSet())
    }

    private fun sources(): Map<String, String> = listOf(File(app, "src/main"), File(app, "../core/src/main")).flatMap { root ->
        root.walk().filter { it.extension == "kt" }.map { it.name to it.readText() }
    }.toMap()

    @Test
    fun `the code writes no log, opens one kind of connection, and stores sealed files only`() {
        val all = sources()
        assertTrue(all.size > 25)
        fun where(words: String) = all.filterValues { Regex(words).containsMatchIn(it) }.keys
        assertEquals(emptySet<String>(), where("""android\.util\.Log\b|\bLog\.[dweiv]\(|\bprintln?\(|printStackTrace|System\.(out|err)|Timber|java\.util\.logging"""))
        assertEquals(setOf("PinnedTls.kt"), where("""\bSocket\(|SSLContext|OkHttpClient\.Builder|HttpURLConnection\b.*open|URL\(|WebView|DownloadManager"""))
        assertEquals(emptySet<String>(), where("""SharedPreferences|DataStore|SQLiteDatabase|openFileOutput|externalCacheDir|getExternal|ClipboardManager|cacheDir"""))
        // OwnApp.kt: a newer app lies there for the moment in which Android reads it. It is no secret.
        assertEquals(setOf("SealedFile.kt", "Vault.kt", "OwnApp.kt"), where("""outputStream\(\)|writeBytes|writeText"""))
        // Of the two parts that others can start, the screen reads nothing of an intent, and Given.kt looks at each piece for the other. The parts of the notifications do, and none of them is exported.
        assertEquals(setOf("AndroidShade.kt", "OpenCard.kt", "Starts.kt", "StayService.kt", "Given.kt", "ShareIn.kt"), where("""onNewIntent|\bintent\b\s*[.?)]|getIntent|PendingIntent"""))
        assertEquals(setOf("Rights.kt", "OpenCard.kt", "ShareIn.kt"), where("""startActivity"""))
        // Nothing is installed or opened, and nothing goes back to the app that shared.
        assertEquals(emptySet<String>(), where("""PackageInstaller|INSTALL_PACKAGE|package-archive.*Intent|setResult|ShortcutManager"""))
        // What a notification carries names its part, and nobody can change it.
        val shade = all.getValue("AndroidShade.kt")
        assertEquals(Regex("PendingIntent\\.get").findAll(shade).count(), Regex("PendingIntent\\.FLAG_IMMUTABLE").findAll(shade).count())
        assertEquals(emptySet<String>(), where("""FLAG_MUTABLE"""))
        // Only the recogniser that works on the phone, never the one that may ask a server.
        assertEquals(emptySet<String>(), where("""createSpeechRecognizer\(|MediaRecorder|AudioRecord"""))
        assertEquals(setOf("Dictation.kt"), where("""createOnDeviceSpeechRecognizer\("""))
        // Files come and go through Android's own pickers.
        assertEquals(setOf("Pickers.kt"), where("""registerForActivityResult\((?!.*RequestPermission)"""))
        assertEquals(emptySet<String>(), where("""MediaStore|READ_MEDIA|READ_EXTERNAL|FileProvider"""))
        // Cut to its round corners, which a surface of its own isn't; and a key that needs an unlocked phone fails on Android 10 to 14.
        assertEquals(setOf("CameraView.kt", "PhotoCamera.kt"), where("""ImplementationMode\.EMBEDDED"""))
        assertEquals(emptySet<String>(), where("""ImplementationMode\.EXTERNAL|setUnlockedDeviceRequired"""))
    }

    /** A picture of an agent's screen stands in memory and nowhere else, and nothing on the phone can type or press in that screen. */
    @Test
    fun `a screen is only looked at, and its picture is never kept`() {
        val all = sources()
        fun where(words: String) = all.filterValues { Regex(words).containsMatchIn(it) }.keys
        assertEquals(setOf("Pictures.kt", "Watching.kt"), where("""(?<!\.)\bscreenPicture\(\w+: ByteArray|screenPicture\(it\.png"""))
        val mine = listOf("Watching.kt", "Rhythm.kt", "Zoom.kt", "ScreenShapes.kt", "LivePicture.kt", "ScreenPage.kt", "ScreensPlace.kt", "StopSheet.kt", "WideScreen.kt")
        for (name in mine) assertFalse(name, Regex("""\bFile\(|Vault|SealedFile|\bvault\b|\boutbox\b|compress\(|Parcel|rememberSaveable.*picture""").containsMatchIn(all.getValue(name)))
        val asks = Regex("""(GET|POST|PUT|PATCH|DELETE)?[^\n]*/screens[^\n]*""").findAll(all.getValue("ScoreApi.kt")).map { it.value }.toList()
        assertEquals(asks.toString(), 4, asks.size)
        assertEquals(asks.toString(), 1, asks.count { "stop" in it })
    }

    @Test
    fun `files stay under 450 lines`() {
        val long = listOf("src", "../core/src").flatMap { File(app, it).walk().filter { f -> f.extension == "kt" && f.readLines().size > 450 } }
        assertFalse(long.toString(), long.isNotEmpty())
    }
}
