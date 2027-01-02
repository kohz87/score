# What the app is made of

Exact versions, each published at least two weeks before it was taken (26 Dec 2026). The SHA-256 of every file is in
`gradle/verification-metadata.xml`. They were written down when the files were first fetched, over HTTPS from Google's and Maven Central's servers: they show any change
since then, not that the first one was right. Gradle itself is pinned in `gradle/wrapper/gradle-wrapper.properties` to the checksum its makers publish.

## In the app

| Library | Version | Licence | What for |
|---|---|---|---|
| Kotlin standard library | 2.4.21 | Apache-2.0 | the language |
| kotlinx-coroutines | 1.11.0 | Apache-2.0 | waiting without blocking the screen |
| kotlinx-serialization-json | 1.13.0 | Apache-2.0 | reading and checking what Score says |
| Jetpack Compose (BOM 2026.12.00: ui 1.13.1, material3 1.5.0) | 2026.12.00 | Apache-2.0 | the screens |
| androidx.activity-compose | 1.13.0 | Apache-2.0 | the one activity, back gesture, edge to edge |
| CameraX (camera2, lifecycle, compose) | 1.7.0 | Apache-2.0 | the camera's picture, without Google Play |
| ZXing core | 3.5.4 | Apache-2.0 | finding the QR code in it, on the phone |
| OkHttp | 5.5.1 | Apache-2.0 | HTTP over the pinned TLS |
| Inter (font files from `@fontsource/inter` 5.3.0) | 5.3.0 | OFL-1.1 (`app/licences/Inter-OFL-1.1.txt`) | the letters of the mock-up |
| Mermaid (`dist/mermaid.min.js`, the web's version) | 13.0.0 | MIT; parts BSD-3-Clause and ISC (`app/licences/mermaid.js-*.txt`) | diagrams in a reply; 2.66 MB, 0.94 MB in the app's file |

With what these bring along the app has 134 libraries: [licences.txt](licences.txt), written by `:app:licences`, which reads the licence in each library's own POM and
fails for any but Apache-2.0, MIT and BSD. The page "Licences" in the app is made from the same list, with the texts in `app/licences/`; the letters and Mermaid, which no POM names, are added there by hand. Not used though many apps have them: Firebase, Google Play services, ML Kit, analytics, crash reports.

Taken out of what the libraries bring: `androidx.profileinstaller` (a part that other programs can call) and the start-up of `androidx.emoji2` (asks Google Play services for a font), and from OkHttp Mozilla's list of
public suffixes (`PublicSuffixDatabase.list`, **MPL-2.0**, which its POM doesn't name): only cookies need it, and the app has none.

**To compare once by hand:** the text for `camera-core` (`app/licences/camera-core-BSD-3-Clause.txt`, for the LibYuv in it) lies in no file of the library; it was written down from the known text.

## Only to build and to test, never in the app

| Tool | Version | Licence | What for |
|---|---|---|---|
| Gradle | 9.9.4 | Apache-2.0 | the build |
| Android Gradle plugin, lint, R8 | 9.5.3 | Apache-2.0, BSD | the build, checks |
| Kotlin and Compose compilers | 2.4.21 | Apache-2.0 | the build |
| JUnit | 4.13.2 | **EPL-1.0** | runs the tests |
| Robolectric, with Android 17 for the JVM | 4.18.1 | MIT, Apache-2.0 | screens and presses without a phone |
| compose ui-test-junit4, MockWebServer, okhttp-tls | as above | Apache-2.0 | the tests |

**For the owner to know:** JUnit's licence, and a few that Robolectric and the Android tools bring for themselves (such as `javax.annotation-api`, CDDL), aren't on the list of AGENTS.md. None of
their code is in the app or in the repository. JUnit was named in the task; the others come with Robolectric and Google's plugin and can't be left out.

Google's Android SDK has its own licence, which the owner agreed to; nothing of it is in the repository.
