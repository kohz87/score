# Score for Android

The phone app of Score. It needs neither Google Play nor any Google service. How it works is in [docs/ANDROID.md](../../docs/ANDROID.md), what it
guards against in [docs/threats/android-app.md](../../docs/threats/android-app.md), what to try on a real phone in [HANDS-ON.md](HANDS-ON.md), and all of it in [HANDS-ON-TESTERS.md](HANDS-ON-TESTERS.md).

The rest of Score doesn't need any of this: `pnpm check` never touches it and needs no Java.

## What has to be there

- **Java 21** (a JDK) and the **Android SDK** with `platforms;android-37.2`, `build-tools;37.0.0`. They may lie in any folder. A person has to agree to Google's
  licence for the SDK once.
- A computer with Linux. The checksums in `gradle/verification-metadata.xml` were made on one; a Mac or Windows needs one more tool file, and the build
  stops until its checksum is added (see the end).

Say once in each terminal where they are. Put your own folders in:

```bash
export JAVA_HOME=/path/to/jdk
export ANDROID_HOME=/path/to/android-sdk
```

All commands below are given in the folder of Score.

## Make the app to try it

```bash
apps/android/gradlew -p apps/android :app:assembleDebug
```

The first time this fetches Gradle and the libraries, a few minutes. After that it works without the network; add `--offline` to be sure.
The app is then at `apps/android/app/build/outputs/apk/debug/app-debug.apk`. It is large (about 18 MB) and carries a test signature: good for trying, not for keeping. How to get it onto the phone is in [HANDS-ON.md](HANDS-ON.md).

**A newer app to try** what happens then: the same command with a higher number. The phone takes it only from the same computer, for the test signature is that computer's own, and never in the place of the app to keep:

```bash
apps/android/gradlew -p apps/android :app:assembleDebug -Pscore.build=5 -Pscore.version=0.2.3
mkdir -p ~/.score/android-app
cp apps/android/app/build/outputs/apk/debug/app-debug.apk ~/.score/android-app/score-0.2.3-5.apk
```

`~/.score` is Score's own folder; if Score was started with another `SCORE_HOME`, take that one.

## Make the app to keep

Android only updates an app that has the same signature as before. So make **one** key, once, and keep it for ever: whoever has it can make
updates that your phone takes for real, and without it you must remove the app and link the phone again.

1. Make the key. Choose a folder **outside** Score. It asks twice for a new password (at least 6 signs; nothing shows while you type), and for nothing else.

   ```bash
   "$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore /a/safe/folder/score-app.p12 \
     -alias score -keyalg EC -groupname secp256r1 -validity 10000 -dname "CN=Score"
   ```

2. Copy the file `score-app.p12` to a second place, such as a USB stick, and keep the password in your password manager.
3. Say where the key is, and type the password (it isn't shown and doesn't get into the terminal's history):

   ```bash
   export SCORE_APP_KEYSTORE=/a/safe/folder/score-app.p12
   read -rs SCORE_APP_KEYSTORE_PASSWORD && export SCORE_APP_KEYSTORE_PASSWORD
   ```

4. Make the app:

   ```bash
   apps/android/gradlew -p apps/android :app:assembleRelease
   unset SCORE_APP_KEYSTORE_PASSWORD
   ```

It is then at `apps/android/app/build/outputs/apk/release/app-release.apk`, about 2.6 MB. Without the key, or with a key inside Score's folder, the build stops
and says why. A phone that has the trial app must unlink and uninstall it first, then link again: the signature is another. If your key has another alias than `score`, name it in `SCORE_APP_KEY_ALIAS`.

For each new version raise `score.build` by one in `gradle.properties` (and `score.version` as you like). The package name is there too, in `score.applicationId`.

## Bring a newer app to the phone

Bring Score itself up to date first: an older one doesn't take what is shared from the newer app. Then:

1. Raise `score.build` and make the app with the same key, as above.
2. See who signed it. The SHA-256 must be the same as last time, or the phone won't take it:

   ```bash
   PATH="$JAVA_HOME/bin:$PATH" "$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --print-certs \
     apps/android/app/build/outputs/apk/release/app-release.apk
   ```

3. Copy it into the folder `android-app` in Score's own folder (`~/.score`, or where `SCORE_HOME` says), named with its version and its build number, which has to be the app's own (else the phone refuses it and says so):

   ```bash
   mkdir -p ~/.score/android-app
   cp apps/android/app/build/outputs/apk/release/app-release.apk ~/.score/android-app/score-0.2.3-5.apk
   ```

The app then says "A newer Score app is ready" under You, This phone, and behind the bell. Score needs no restart, and takes the highest build number that lies there (at most 25 MB). To take it back, delete the file.

## Check it

```bash
apps/android/gradlew -p apps/android :core:test :app:testDebugUnitTest :app:lintDebug :app:lintRelease :app:licences
apps/android/gradlew -p apps/android :core:contractTest
```

The second one starts Score's real door on this computer, on a free port and in a throw-away folder, and links the app's own code to it. It needs Node and
`pnpm install`, and touches no Score that is running.

- `:app:licences` also writes `licences.txt` anew; it belongs into the same commit as a changed library.
- Pictures of all screens (light, dark, large letters, a narrow phone): add `-Pscreenshots=/some/folder` to `:app:testDebugUnitTest --rerun`.
- The worked examples for the proofs, if the contract changes: `node apps/android/door/make-vectors.mjs`.
- The font files, if the web's font changes: `node apps/android/scripts/make-fonts.mjs`.

When you are done, `apps/android/gradlew -p apps/android --stop` ends the helper that Gradle leaves running.

## When a library changes

Versions are in `gradle/libs.versions.toml`. Every file that is fetched is compared with its SHA-256 in `gradle/verification-metadata.xml`; an unknown or changed
one stops the build. After a wanted change, write the checksums anew, read the difference, and update `DEPENDENCIES.md`. With the release key named as above:

```bash
apps/android/gradlew -p apps/android --write-verification-metadata sha256 \
  :app:assembleDebug :app:assembleRelease :core:test :core:contractTest :app:testDebugUnitTest :core:lint :app:lintDebug :app:lintRelease :app:licences
```
