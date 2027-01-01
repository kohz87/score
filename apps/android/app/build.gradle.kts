import com.android.build.api.artifact.SingleArtifact
import org.gradle.api.artifacts.component.ModuleComponentIdentifier

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

fun setting(name: String) = providers.gradleProperty(name).get()

/** The owner's key: a file outside the repository, named here and nowhere stored. */
val releaseKey = providers.environmentVariable("SCORE_APP_KEYSTORE").orNull?.let(::File)
val releasePassword = providers.environmentVariable("SCORE_APP_KEYSTORE_PASSWORD").orNull

android {
    namespace = "app.score.companion"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = setting("score.applicationId")
        minSdk = 29
        // Compiled with 37, made for 36: see "Android 17 and the home network" in docs/ANDROID.md.
        targetSdk = 36
        versionCode = setting("score.build").toInt()
        versionName = setting("score.version")
        // The app speaks English only; without this the libraries bring ninety languages.
        androidResources.localeFilters += "en"
    }
    // OkHttp brings Mozilla's list of public suffixes, whose licence (MPL-2.0) isn't one of ours. Only cookies need it, and the app has none.
    androidResources.ignoreAssetsPatterns += "!PublicSuffixDatabase.list"
    signingConfigs {
        if (releaseKey != null && releaseKey.isFile && releasePassword != null) {
            create("owner") {
                storeFile = releaseKey
                storePassword = releasePassword
                keyAlias = providers.environmentVariable("SCORE_APP_KEY_ALIAS").getOrElse("score")
                keyPassword = releasePassword
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("owner")
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    // This list, sealed for Google Play's eyes only, would be in every APK. The app isn't in that shop.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
    // Packed, so that the debug app stays under the 25 MB that Score lets one download (apps/android/HANDS-ON.md).
    packaging { dex.useLegacyPackaging = true }
    packaging { resources.excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "DebugProbesKt.bin", "**/*.kotlin_builtins", "META-INF/*.version") }
    lint {
        abortOnError = true
        checkDependencies = true
        checkReleaseBuilds = false
        warningsAsErrors = false
        // Chosen by hand, see above.
        disable += "OldTargetApi"
        // These ask the network for newer versions, which are chosen by hand too.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
    }
    testOptions.unitTests {
        isIncludeAndroidResources = true
        isReturnDefaultValues = false
    }
}

kotlin { compilerOptions { allWarningsAsErrors = true } }

/** What the finished app says of itself, libraries included; PromisesTest reads it. */
var finished: Provider<RegularFile>? = null
androidComponents {
    onVariants(selector().withBuildType("release")) { finished = it.artifacts.get(SingleArtifact.MERGED_MANIFEST) }
}

/** Android itself for Robolectric, fetched and checked by Gradle like every library, so that no test needs the network. */
val androidForTests = configurations.create("androidForTests") { isTransitive = false }

// Would bring a part that other programs can call, for a slightly faster first start.
configurations.configureEach { exclude(group = "androidx.profileinstaller") }

dependencies {
    implementation(project(":core"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.coroutines.android)
    implementation(libs.camera.camera2)
    implementation(libs.camera.lifecycle)
    implementation(libs.camera.compose)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.test)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.serialization.json)
    debugImplementation(libs.compose.test.manifest)
    androidForTests(libs.android.tests)
}

val androidJars = tasks.register<Sync>("androidForTests") {
    from(androidForTests)
    into(layout.buildDirectory.dir("android-for-tests"))
}
tasks.withType<Test>().configureEach {
    dependsOn(androidJars)
    maxHeapSize = "1536m"
    // The clock on the pictures is the same everywhere.
    systemProperty("user.timezone", "UTC")
    systemProperty("robolectric.offline", "true")
    systemProperty("robolectric.dependency.dir", layout.buildDirectory.dir("android-for-tests").get().asFile.path)
    // `-Pscreenshots=<folder>`: where the pictures of the screens go; without it none are written.
    providers.gradleProperty("screenshots").orNull?.let { systemProperty("score.screenshots", it) }
    // How long the worst messages took, for whoever wants the numbers.
    providers.gradleProperty("measured").orNull?.let { systemProperty("score.measured", it) }
    systemProperty("score.app", projectDir.path)
    jvmArgumentProviders += CommandLineArgumentProvider { listOf("-Dscore.manifest=${finished!!.get().asFile.path}") }
    inputs.file(provider { finished!!.get() })
    // Every file that goes into the app, by the library it is of: LicencesTest compares the page with it.
    val shipped = configurations.named("releaseRuntimeClasspath").map { all ->
        all.incoming.artifactView { attributes.attribute(ArtifactTypeDefinition.ARTIFACT_TYPE_ATTRIBUTE, "android-classes-jar") }.artifacts.artifacts
            .mapNotNull { it.id.componentIdentifier as? ModuleComponentIdentifier }.distinct().joinToString(",")
    }
    jvmArgumentProviders += CommandLineArgumentProvider { listOf("-Dscore.libraries=${shipped.get()}") }
    dependsOn("processReleaseManifest")
}

/** A release is signed with the owner's key or not made at all. */
val checkReleaseKey = tasks.register("checkReleaseKey") {
    val problem = when {
        releaseKey == null -> "SCORE_APP_KEYSTORE isn't set: it names the file with your signing key."
        !releaseKey.isFile -> "The file that SCORE_APP_KEYSTORE names isn't there: $releaseKey"
        releaseKey.canonicalFile.startsWith(rootDir.resolve("../..").canonicalFile) -> "Your signing key lies inside the repository. Move it somewhere else first."
        releasePassword.isNullOrEmpty() -> "SCORE_APP_KEYSTORE_PASSWORD isn't set: it is the password of your signing key."
        else -> null
    }
    doLast { if (problem != null) throw GradleException("No release was built. $problem See apps/android/README.md.") }
}
// First of all, before minutes of work.
tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    if (gradle.startParameter.taskNames.any { "assembleRelease" in it || "bundleRelease" in it }) dependsOn(checkReleaseKey)
}
tasks.matching { it.name in listOf("packageRelease", "bundleRelease", "signReleaseBundle") }.configureEach { dependsOn(checkReleaseKey) }

/** What the app says of itself to Score, which reads it in the signed file before it offers the app to a phone (decision 282). */
abstract class AppFacts : DefaultTask() {
    @get:Input abstract val words: Property<String>
    @get:OutputDirectory abstract val folder: DirectoryProperty

    @TaskAction fun write() = folder.get().file("score-app.json").asFile.writeText(words.get())
}
val appFacts = tasks.register<AppFacts>("appFacts") {
    words.set("""{"app":"${setting("score.applicationId")}","build":${setting("score.build").toInt()},"version":"${setting("score.version")}","needs":${setting("score.needs").toInt()}}""")
    folder.set(layout.buildDirectory.dir("generated/app-facts"))
}
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(appFacts, AppFacts::folder) }

apply(from = "licences.gradle.kts")
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(tasks.named("licencePage")) { made -> made.property("page") as DirectoryProperty } }
