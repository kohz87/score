import groovy.xml.XmlSlurper
import groovy.xml.slurpersupport.GPathResult
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.maven.MavenModule
import org.gradle.maven.MavenPomArtifact

// `gradlew :app:licences`: every library inside the app with the licence that its own POM names. It fails for any other licence than
// those AGENTS.md allows, and writes the list that DEPENDENCIES.md points to.

val allowed = listOf(
    Regex("(The )?Apache( Software)?( License|-2\\.0)?,?( Version)? ?(2\\.0)?|Apache-2\\.0|Apache 2\\.0|The Apache License, Version 2\\.0", RegexOption.IGNORE_CASE),
    Regex("(The )?MIT( License)?", RegexOption.IGNORE_CASE),
    Regex("(The )?(New )?BSD.*", RegexOption.IGNORE_CASE),
)

tasks.register("licences") {
    description = "Lists what is inside the app and checks each licence."
    group = "verification"
    val list = layout.projectDirectory.file("../licences.txt")
    doLast {
        fun poms(ids: Collection<ModuleComponentIdentifier>) = dependencies.createArtifactResolutionQuery().forComponents(ids)
            .withArtifacts(MavenModule::class, MavenPomArtifact::class).execute().resolvedComponents.associate { one ->
                val file = one.getArtifacts(MavenPomArtifact::class).filterIsInstance<ResolvedArtifactResult>().first().file
                one.id as ModuleComponentIdentifier to XmlSlurper().parse(file)
            }
        fun GPathResult.at(name: String) = getProperty(name) as GPathResult
        fun named(pom: GPathResult) = pom.at("licenses").at("license").at("name").map { it.toString().trim() }.distinct()

        val shipped = configurations.getByName("releaseRuntimeClasspath").incoming.resolutionResult.allComponents
            .map { it.id }.filterIsInstance<ModuleComponentIdentifier>()
        val lines = mutableListOf<String>()
        val wrong = mutableListOf<String>()
        for ((id, pom) in poms(shipped).entries.sortedBy { it.key.toString() }) {
            var names = named(pom)
            var child: GPathResult = pom
            // Some name their licence in a parent only.
            while (names.isEmpty() && !child.at("parent").isEmpty) {
                val (group, name, version) = listOf("groupId", "artifactId", "version").map { child.at("parent").at(it).toString() }
                child = XmlSlurper().parse(configurations.detachedConfiguration(dependencies.create("$group:$name:$version@pom")).singleFile)
                names = named(child)
            }
            lines += "$id  ${names.joinToString(" / ").ifEmpty { "?" }}"
            if (names.isEmpty() || names.any { one -> allowed.none { it.matches(one) } }) wrong += lines.last()
        }
        list.asFile.writeText(lines.joinToString("\n", postfix = "\n"))
        if (wrong.isNotEmpty()) throw GradleException("Not Apache-2.0, MIT or BSD:\n${wrong.joinToString("\n")}")
        logger.lifecycle("${lines.size} libraries, all Apache-2.0, MIT or BSD.")
    }
}
