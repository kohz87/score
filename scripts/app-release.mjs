// Builds the signed phone app and prints the command that would publish it (decision 282): `scripts/score app-release`. It publishes nothing.
// The launcher asks for the password at each build and hands it over in the environment; here it only goes on to Gradle.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_LEVEL } from '../packages/contract/src/app-updates.ts'
import { apkParts } from '../apps/server/src/domain/app-updates/apk-file.ts'
import { signerOf } from '../apps/server/src/domain/app-updates/apk-signature.ts'
import { appFileName } from '../apps/server/src/domain/app-updates/app-file.ts'
import { APP_KEY } from '../apps/server/src/domain/app-updates/key.ts'
import { APP_ID, signedApp } from '../apps/server/src/domain/app-updates/signed-app.ts'
import { keytool, quoted, ROOT, stop, whyNoKeyFile } from './app-tools.mjs'

const ANDROID = join(ROOT, 'apps/android')
const OUT = join(ANDROID, 'app/build/outputs/apk/release')
const { SCORE_APP_KEYSTORE: key, SCORE_APP_KEYSTORE_PASSWORD: password, ANDROID_HOME } = process.env

keytool()
const aapt2 = join(ANDROID_HOME ?? '', 'build-tools/37.0.0/aapt2')
if (!ANDROID_HOME || !existsSync(aapt2))
  stop('Say where the Android SDK is first: export ANDROID_HOME=/path/to/android-sdk')
if (!key)
  stop(
    'Say where your signing key is first: export SCORE_APP_KEYSTORE=/a/safe/folder/score-app.p12',
  )
if (!existsSync(key)) stop(`There is no key at ${key}. scripts/score app-key makes one.`)
const problem = whyNoKeyFile(key)
if (problem) stop(problem)
// The launcher asks for the password only after all of this is right.
if (process.argv[2] === 'ready') process.exit(0)
if (!password) stop('No password was typed, so nothing was built.')

// A Gradle that stayed would keep the password in its memory.
const built = spawnSync(
  join(ANDROID, 'gradlew'),
  ['-p', ANDROID, '--no-daemon', '--console=plain', ':app:assembleRelease'],
  { stdio: 'inherit' },
)
// Nothing that is started after this gets it.
delete process.env.SCORE_APP_KEYSTORE_PASSWORD
if (built.status !== 0)
  stop('The app wasn’t built; what is wrong stands above. Nothing was named or changed.')

const made = join(OUT, 'app-release.apk')
const apk = readFileSync(made)
// With Score's own check, so a change in how the build tools sign is noticed here and not by every Score.
const signer = signerIn(apk)
const app = signedApp(apk, signer)
if (!app.ok) stop('Score wouldn’t take this app: it doesn’t say inside which version it is.')
const { build, version, needs } = app.facts
// What Android goes by must be the same as what Score reads.
const { stdout } = spawnSync(aapt2, ['dump', 'badging', made], {
  encoding: 'utf8',
  maxBuffer: 1 << 26,
})
if (
  !stdout.startsWith(`package: name='${APP_ID}' versionCode='${build}' versionName='${version}' `)
)
  stop('The app says another name or version to Android than to Score.')
if (needs > APP_LEVEL)
  stop(`The app needs level ${needs} of Score, and this Score has ${APP_LEVEL}.`)

const name = appFileName(app.facts)
const file = join(OUT, name)
copyFileSync(made, file)
console.log(`\nVersion ${version}, build ${build}, signed by\n${signer}\n${file}\n`)
if (APP_KEY === null)
  stop(
    'Score has no key yet. Put this fingerprint into apps/server/src/domain/app-updates/key.ts as APP_KEY first; until then no Score would take the app.',
  )
if (APP_KEY !== signer)
  stop(
    'This isn’t the key that Score knows (apps/server/src/domain/app-updates/key.ts), so no Score would take the app. Don’t publish it.',
  )
console.log(`Nothing was published. Try the file on your phone first. Then this command publishes it, and every Score that is set up finds it within a day:

gh release create app-v${version}-${build} ${quoted(file)} \\
  --repo kohz87/score --latest=false \\
  --title 'Score app ${version} (build ${build})' --notes 'The Score app for Android. Your own Score fetches it and offers it to your phone.'
`)

function signerIn(bytes) {
  try {
    return signerOf(apkParts(bytes))
  } catch {
    return stop(
      'Score wouldn’t take this app: it isn’t signed in the one way that Score checks. Don’t publish it.',
    )
  }
}
