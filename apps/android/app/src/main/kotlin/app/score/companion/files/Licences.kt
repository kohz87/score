package app.score.companion.files

import android.content.res.AssetManager

/** What stands in `licences/`, made by the build from its own list (`licences.gradle.kts`). */
class Licences(private val assets: AssetManager) {
    class Library(val name: String, val licence: String, val texts: List<String>)

    private fun read(name: String) = assets.open("licences/$name.txt").use { it.readBytes().decodeToString() }

    val all: List<Library> by lazy { read("list").lines().filter(String::isNotEmpty).map { line -> line.split('\t').let { (name, licence, texts) -> Library(name, licence, texts.split(',').filter(String::isNotEmpty)) } } }

    /** In pieces, for a whole one is longer than a screen can lay out at once. */
    fun text(name: String): List<String> = read(name).split(Regex("\n\\s*\n")).map(String::trimEnd).filter(String::isNotEmpty)
}
