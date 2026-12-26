plugins {
    alias(libs.plugins.android.lint)
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
        allWarningsAsErrors = true
    }
}
java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

lint {
    abortOnError = true
    // PinnedTls compares one key, which is stricter than what this rule fears; DoorTest and the contract test show it.
    disable += "CustomX509TrustManager"
    disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
}

dependencies {
    api(libs.coroutines)
    api(libs.okhttp)
    implementation(libs.serialization.json)
    implementation(libs.zxing)
    testImplementation(libs.junit)
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.coroutines.test)
}

// The examples that the server's own tests check its signatures with: one file for both sides.
sourceSets.test { resources { srcDir(rootDir.resolve("../server/test/fixtures/phone")); include("*.json") } }

tasks.test {
    useJUnit()
    maxHeapSize = "768m"
    // Needs Node and the rest of the repository; see contractTest.
    exclude("**/contract/**")
}

// Links the app's own code to Score's real door (door/open-door.ts), on 127.0.0.1. Needs `pnpm install` in the repository.
tasks.register<Test>("contractTest") {
    description = "Links with a real Score on this computer, reads from it, and is removed."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    useJUnit()
    include("**/contract/**")
    maxHeapSize = "768m"
    systemProperty("score.repository", rootDir.resolve("../..").canonicalPath)
    // The other side isn't an input Gradle knows, so it always runs.
    outputs.upToDateWhen { false }
}
