// Two parts: `core` is plain Kotlin (linking, the pinned connection, what the server says) and is tested without Android;
// `app` is what needs a phone (Keystore, camera, screens).
pluginManagement {
    repositories {
        google()
        mavenCentral()
    }
}
dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "score-companion"
include(":core", ":app")
