package app.score.companion

import app.score.companion.files.Licences
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** The page of licences beside what is really in the app. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class LicencesTest {
    private val assets = RuntimeEnvironment.getApplication().assets
    private val page = Licences(assets)
    private val app = File(checkNotNull(System.getProperty("score.app")))

    /** By the files that go into the app, which is another question to the build than the one the page is made from. */
    @Test
    fun `every library in the app stands on the page with its licence and its text, and the list in the repository is the same`() {
        val shipped = checkNotNull(System.getProperty("score.libraries")).split(',').toSet()
        assertTrue("${shipped.size}", shipped.size > 60)
        assertEquals(emptySet<String>(), shipped - page.all.map { it.name }.toSet())
        for (one in page.all) {
            assertTrue(one.name, one.texts.isNotEmpty() && one.licence.split(", ").all { it in setOf("Apache-2.0", "MIT", "BSD-3-Clause", "ISC", "OFL-1.1") })
            val words = one.texts.flatMap(page::text).joinToString("\n")
            for ((licence, says) in mapOf("Apache-2.0" to "Apache License", "MIT" to "Permission is hereby granted, free of charge", "BSD-3-Clause" to "Redistributions in binary form", "ISC" to "ISC License", "OFL-1.1" to "SIL OPEN FONT LICENSE"))
                if (licence in one.licence) assertTrue("${one.name} without the text of $licence", says in words)
        }
        assertEquals("Run `gradlew :app:licences`", File(app, "../licences.txt").readLines(), page.all.map { "${it.name}  ${it.licence}" })
    }

    /** Mozilla's list (MPL-2.0) comes inside OkHttp, and no POM names it. */
    @Test
    fun `nothing else of a library lies among the assets`() {
        assertFalse(assets.list("").orEmpty().any { it.startsWith("PublicSuffix") })
        assertEquals(page.all.flatMap { it.texts }.map { "$it.txt" }.toSet() + "list.txt", assets.list("licences").orEmpty().toSet())
    }
}
