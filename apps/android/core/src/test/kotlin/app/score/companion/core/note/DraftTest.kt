package app.score.companion.core.note

import app.score.companion.core.forAll
import app.score.companion.core.keep.SealedFile
import app.score.companion.core.keep.Sealer
import app.score.companion.core.keep.Vault
import java.io.File
import java.nio.file.Files
import kotlin.system.measureNanoTime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What waits on the phone, and what Score takes of it. */
class DraftTest {
    @Test
    fun `a title is as long as Score takes it, keeps what stands behind, and is never cut through a sign`() = forAll(3_000) { random ->
        val signs = listOf("a", "ü", "😀", " ", "👩‍💻")
        val title = buildString { repeat(random.nextInt(400)) { append(signs[random.nextInt(signs.size)]) } }
        for (behind in listOf("", ", from this phone")) {
            val cut = titleOf(title, behind)
            assertTrue(cut.length <= LONGEST_TITLE)
            assertTrue(cut.endsWith(behind) && title.startsWith(cut.removeSuffix(behind)))
            if (title.length + behind.length <= LONGEST_TITLE) assertEquals(title + behind, cut)
            else assertTrue(cut.length >= LONGEST_TITLE - 1)
            assertFalse(cut.removeSuffix(behind).lastOrNull()?.isHighSurrogate() == true)
        }
    }

    @Test
    fun `what is to be forgotten outlives the app, beside the notes, and the file goes with the last of both`() = runBlocking {
        val folder = Files.createTempDirectory("drafts").toFile()
        val plain = object : Sealer { override fun seal(plain: ByteArray) = plain; override fun open(sealed: ByteArray) = sealed }
        fun drafts() = Drafts(SealedFile(File(folder, "notes"), plain, 9_000_000), Vault(File(folder, "files")), Dispatchers.Unconfined)
        val one = Forget("lead", "Memory/lead/a.md", "abc", "key-1")
        drafts().run { open(); put(NoteDraft("n", title = "Milk")); put(one); put(one) }
        drafts().run {
            open()
            assertEquals(listOf(one), forgets)
            assertEquals("Milk", all.value.single().title)
            drop("n")
        }
        drafts().run { open(); assertEquals(listOf(one), forgets); drop(one) }
        assertFalse(File(folder, "notes").exists())
        folder.deleteRecursively()
        Unit
    }

    @Test
    fun `a line full of brackets is marked as fast as any other`() {
        fun ms(text: String) = (1..5).minOf { measureNanoTime { marksOf(text) } } / 1_000_000.0
        val plain = "word ".repeat(6_400)
        for (odd in listOf("[[a", "[a](b", " _a", "[[a|", "[a]", " *a_")) {
            val took = ms(odd.repeat(32_000 / odd.length))
            println("32,000 signs of \"$odd\": ${took.toLong()} ms, of words ${ms(plain).toLong()} ms")
            assertTrue("$odd takes $took ms", took < 60)
        }
    }
}
