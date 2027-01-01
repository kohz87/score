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
apps/android/gradlew -p apps/android :app:assembleDebug -Pscore.build=7 -Pscore.version=0.2.5
mkdir -p ~/.score/android-app
cp apps/android/app/build/outputs/apk/debug/app-debug.apk ~/.score/android-app/score-0.2.5-7.apk
```

`~/.score` is Score's own folder; if Score was started with another `SCORE_HOME`, take that one.

## Make the app to keep

Android only updates an app that has the same signature as before. So make **one** key, once, and keep it for ever: whoever has it can make
updates that your phone takes for real, and without it you must remove the app and link the phone again.

1. Make the key. Choose a folder **outside** Score. Java's own `keytool` asks for a new password (at least 6 signs; nothing shows while you type) twice, and once more to read the certificate.

   ```bash
   scripts/score app-key /a/safe/folder/score-app.p12
   ```

2. Copy the file `score-app.p12` to a second place, such as a USB stick, and keep the password in your password manager. Neither ever goes to GitHub.
3. It ends with the fingerprint of the key, 64 signs, which is public. `scripts/score app-key show /a/safe/folder/score-app.p12` shows it again. Put it into `apps/server/src/domain/app-updates/key.ts` as `APP_KEY`: from then on that Score looks for new versions on GitHub and takes only what this key has signed.
4. Say where the key is and make the app. It asks for the password each time, shows it nowhere and keeps it nowhere:

   ```bash
   export SCORE_APP_KEYSTORE=/a/safe/folder/score-app.p12
   scripts/score app-release
   ```

It checks the finished file with Score's own check, so when a later version of the build tools signs in another way, it stops here. It says the version and who signed it, and where the file is: `apps/android/app/build/outputs/apk/release/score-<version>-<build>.apk`, about 2.8 MB. Without the key, or with a key inside Score's folder, it stops
and says why. A phone that has the trial app must unlink and uninstall it first, then link again: the signature is another. If your key has another alias than `score`, name it in `SCORE_APP_KEY_ALIAS`.

For each new version raise `score.build` by one in `gradle.properties` (and `score.version` as you like). The package name is there too, in `score.applicationId`.

**When the app needs a newer Score** than the one before did, because it uses something that an older Score doesn't have: raise `APP_LEVEL` in `packages/contract/src/app-updates.ts` by one, with the change of Score, and set
`score.needs` in `gradle.properties` to that number. A Score of a lower level then holds the app back until it is updated itself. It looks only at the highest build, so an older app that would fit, and that it hasn't fetched yet, doesn't come either. Leave both alone when the app also works with the older Score.

## Publish a version

1. Raise `score.build`, and `score.version` as you like.
2. `scripts/score app-release`. Install that file on a phone and try it.
3. Run the command that it printed (`gh release create app-v… `). **Score never publishes by itself.** Every Score that has the fingerprint finds the app within a day, or at **Check now** in Settings, Devices, checks it, and offers it to its phones.

To take a version back, delete its release on GitHub. A Score that has fetched it keeps it until you delete it from `android-app-github` in Score's folder too. A phone that has it can't go back: publish a higher build.

**The first time** each phone needs the signed app by hand, for it has another signature than the trial app: unlink and uninstall that one, install the signed one, link again. From then on it is told of each newer one.

## Bring a newer app to the phone by hand

Without GitHub, or for an app that you signed with a key of your own.

Bring Score itself up to date first: an older one doesn't take what is shared from the newer app. Then:

1. Raise `score.build` and make the app with the same key, as above.
2. `scripts/score app-release` says who signed it. To ask Android's own tool: the SHA-256 must be the same as last time, or the phone won't take it:

   ```bash
   PATH="$JAVA_HOME/bin:$PATH" "$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --print-certs \
     apps/android/app/build/outputs/apk/release/app-release.apk
   ```

3. Copy it into the folder `android-app` in Score's own folder (`~/.score`, or where `SCORE_HOME` says), named with its version and its build number, which has to be the app's own (else the phone refuses it and says so):

   ```bash
   mkdir -p ~/.score/android-app
   cp apps/android/app/build/outputs/apk/release/app-release.apk ~/.score/android-app/score-0.2.5-7.apk
   ```

The app then says "A newer Score app is ready" under You, This phone, and behind the bell. Score needs no restart, and takes the highest build number that lies there (at most 25 MB). To take it back, delete the file.
What lies there is offered to **every** linked phone, whoever signed its app; a phone whose app has another signature fetches it and then refuses it with a warning. So don't put the signed app there while a phone still has the trial app.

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
