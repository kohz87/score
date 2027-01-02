import groovy.xml.XmlSlurper
import groovy.xml.slurpersupport.GPathResult
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import java.security.MessageDigest
import java.util.zip.ZipFile
import org.gradle.maven.MavenModule
import org.gradle.maven.MavenPomArtifact

// Every library inside the app, with the licence that its own POM names and with the texts that its own file carries. It fails for any other
// licence than those AGENTS.md allows. `licencePage` makes what the app shows under "Licences" and runs with each build; `:app:licences`
// writes the same list where DEPENDENCIES.md points to.

val allowed = listOf(
    Regex("(The )?Apache( Software)?( License|-2\\.0)?,?( Version)? ?(2\\.0)?|Apache-2\\.0|Apache 2\\.0|The Apache License, Version 2\\.0", RegexOption.IGNORE_CASE),
    Regex("(The )?MIT( License)?", RegexOption.IGNORE_CASE),
    Regex("(The )?(New )?BSD.*", RegexOption.IGNORE_CASE),
)

/** Texts that a POM names and the library's file doesn't carry. The first word of the file's name says whose. */
val ownTexts = layout.projectDirectory.dir("licences")

abstract class LicencePage : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.NONE) abstract val libraries: ConfigurableFileCollection
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) abstract val texts: DirectoryProperty
    @get:OutputDirectory abstract val page: DirectoryProperty
    @get:Internal var write: (File) -> Unit = {}

    @TaskAction fun make() = write(page.get().asFile)
}

fun GPathResult.at(name: String) = getProperty(name) as GPathResult
fun named(pom: GPathResult) = pom.at("licenses").at("license").at("name").map { it.toString().trim() }.distinct()

fun licencesOf(ids: Collection<ModuleComponentIdentifier>): Map<ModuleComponentIdentifier, List<String>> =
    dependencies.createArtifactResolutionQuery().forComponents(ids).withArtifacts(MavenModule::class, MavenPomArtifact::class).execute().resolvedComponents.associate { one ->
        val pom = XmlSlurper().parse(one.getArtifacts(MavenPomArtifact::class).filterIsInstance<ResolvedArtifactResult>().first().file)
        var names = named(pom)
        var child: GPathResult = pom
        // Some name their licence in a parent only.
        while (names.isEmpty() && !child.at("parent").isEmpty) {
            val (group, name, version) = listOf("groupId", "artifactId", "version").map { child.at("parent").at(it).toString() }
            child = XmlSlurper().parse(configurations.detachedConfiguration(dependencies.create("$group:$name:$version@pom")).singleFile)
            names = named(child)
        }
        one.id as ModuleComponentIdentifier to names
    }

fun shortOf(licence: String) = when {
    "apache" in licence.lowercase() -> "Apache-2.0"
    "mit" in licence.lowercase() -> "MIT"
    else -> "BSD-3-Clause"
}

/** `list.txt`: per line a library, its licences and the names of its texts, with tabs between them; beside it the texts, each once. */
fun writePage(to: File) {
    to.deleteRecursively()
    val folder = to.resolve("licences").apply { mkdirs() }
    fun text(words: String): String {
        val clean = words.replace("\r\n", "\n").trim('\n') + "\n"
        val name = MessageDigest.getInstance("SHA-256").digest(clean.toByteArray()).take(8).joinToString("") { "%02x".format(it) }
        folder.resolve("$name.txt").writeText(clean)
        return name
    }
    val shipped = configurations.getByName("releaseRuntimeClasspath").incoming
    val all = shipped.resolutionResult.allComponents.map { it.id }.filterIsInstance<ModuleComponentIdentifier>()
    val files = shipped.artifactView { attributes.attribute(ArtifactTypeDefinition.ARTIFACT_TYPE_ATTRIBUTE, "aar"); isLenient = true }.artifacts.artifacts +
        shipped.artifactView { attributes.attribute(ArtifactTypeDefinition.ARTIFACT_TYPE_ATTRIBUTE, "jar"); isLenient = true }.artifacts.artifacts
    val carried = files.groupBy { it.id.componentIdentifier }.mapValues { (_, own) ->
        own.map { it.file }.distinct().filter { it.isFile }.flatMap { file ->
            ZipFile(file).use { zip ->
                zip.entries().asSequence().filter { !it.isDirectory && Regex("(^|/)(licen[cs]e|notice|copying)[^/]*$", RegexOption.IGNORE_CASE).containsMatchIn(it.name) && !it.name.endsWith(".class") }
                    .map { text(zip.getInputStream(it).readBytes().decodeToString()) }.toList()
            }
        }
    }
    val own = ownTexts.asFile.listFiles().orEmpty().associateBy { it.name }
    val apache = own.getValue("Apache-2.0.txt").readText()
    val wrong = mutableListOf<String>()
    val lines = licencesOf(all).entries.sortedBy { it.key.toString() }.map { (id, names) ->
        if (names.isEmpty() || names.any { one -> allowed.none { it.matches(one) } }) wrong += "$id  ${names.joinToString(" / ").ifEmpty { "?" }}"
        val short = names.map(::shortOf).distinct()
        val with = carried[id].orEmpty() + listOfNotNull(text(apache).takeIf { "Apache-2.0" in short }) + own.filterKeys { it.startsWith("${id.module}-") }.values.map { text(it.readText()) }
        // A library that is only a name for others carries nothing that needs a text of its own.
        if (id in carried && with.isEmpty() || "BSD-3-Clause" in short && own.keys.none { it.startsWith("${id.module}-") }) wrong += "$id  has no text of its licence"
        "$id\t${short.joinToString(", ")}\t${with.distinct().joinToString(",")}"
    }
    if (wrong.isNotEmpty()) throw GradleException("Not Apache-2.0, MIT or BSD, or without its text:\n${wrong.joinToString("\n")}")
    val letters = "Inter (the letters)\tOFL-1.1\t${text(own.getValue("Inter-OFL-1.1.txt").readText())}"
    // A file among the assets, which no POM names. Its notices name what its makers took over from others.
    val mermaid = "Mermaid 13.0.0\tMIT, BSD-3-Clause, ISC\t" + listOf("MIT", "notices").joinToString(",") { text(own.getValue("mermaid.js-$it.txt").readText()) }
    folder.resolve("list.txt").writeText((lines + letters + mermaid).joinToString("\n", postfix = "\n"))
}

val licencePage = tasks.register<LicencePage>("licencePage") {
    description = "Makes the page of licences that the app shows."
    libraries.from(configurations.named("releaseRuntimeClasspath"))
    texts.set(ownTexts)
    page.set(layout.buildDirectory.dir("generated/licence-page"))
    write = ::writePage
}

tasks.register("licences") {
    description = "Lists what is inside the app and checks each licence."
    group = "verification"
    dependsOn(licencePage)
    val list = layout.projectDirectory.file("../licences.txt")
    doLast {
        val lines = licencePage.get().page.get().file("licences/list.txt").asFile.readLines().map { it.substringBeforeLast('\t').replace("\t", "  ") }
        list.asFile.writeText(lines.joinToString("\n", postfix = "\n"))
        logger.lifecycle("${lines.size} lines, all Apache-2.0, MIT, BSD, ISC or OFL.")
    }
}
