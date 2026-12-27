package app.score.companion.model

import app.score.companion.core.api.nameOf
import app.score.companion.core.api.Notes as NoteList

// Names and links, by the list that was read last.

private const val CHOICES = 5

/** For the sheets that choose one: by the letters of its name, those that begin so first. */
fun Notes.named(words: String, but: String? = null): List<NoteList.Row> {
    val asked = words.trim()
    val rows = all?.notes.orEmpty().filter { it.path != but && (asked.isEmpty() || it.title.contains(asked, ignoreCase = true) || nameOf(it.path).contains(asked, ignoreCase = true)) }
    return if (asked.isEmpty()) rows.sortedByDescending { it.at }.take(CHOICES)
    else rows.sortedWith(compareBy<NoteList.Row> { !it.title.equals(asked, true) }.thenBy { !it.title.startsWith(asked, true) }.thenByDescending { it.at }).take(CHOICES)
}

/** As the web writes it: the name of the file, or its whole path when another file has that name too. */
fun Notes.linkTo(path: String): String = nameOf(path).let { name -> if (all?.notes.orEmpty().count { nameOf(it.path).equals(name, ignoreCase = true) } > 1) path.removeSuffix(".md") else name }

/** What a link leads to. Null: no such note. */
fun Notes.target(one: WrittenNote, target: String): String? {
    val asked = target.substringBefore('#').substringBefore('|').trim()
    one.note?.links?.find { it.target == target || it.target == asked }?.path?.let { return it }
    val paths = all?.notes.orEmpty().map { it.path }
    return paths.find { it.equals("$asked.md", true) || it.equals(asked, true) } ?: paths.filter { nameOf(it).equals(asked, true) }.singleOrNull()
}

/** Only a move changes the name of a file; the link of it goes to the chat, never its text. */
fun Notes.askAbout(one: WrittenNote): String? = one.draft.path?.takeIf { one.note?.mainAgentReads == true }?.let { "[[${it.removeSuffix(".md")}]]" }
