// The owner's key and the signed phone app (decision 282): what the two scripts refuse, and that they neither publish nor tell a password.
// Java, Gradle and GitHub aren't there: keytool is a made-up one that writes down how it was called.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs' // prettier-ignore
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { APP_LEVEL } from '../packages/contract/src/app-updates.ts'
import { apkParts } from '../apps/server/src/domain/app-updates/apk-file.ts'
import { Bytes } from '../apps/server/src/domain/app-updates/bytes.ts'
import { APP_ID } from '../apps/server/src/domain/app-updates/signed-app.ts'

const ROOT = resolve('.')
const PASSWORD = 'made-up-password'
const APKS = 'apps/server/test/fixtures/app-updates'
/** The certificate in an app that the real tool signed. */
function certificateOf(name) {
  const block = new Bytes(apkParts(readFileSync(`${APKS}/${name}.apk`)).signing.get(0x7109871a))
  const signed = new Bytes(new Bytes(block.only()).piece())
  signed.piece()
  return signed.only()
}
const CERTIFICATE = certificateOf('v2')
const print = (bytes) => createHash('sha256').update(bytes).digest('hex')
let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-app-key-'))
  const bin = join(dir, 'jdk/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(
    join(bin, 'keytool'),
    `#!/bin/bash
echo "$*" >>'${dir}/called'
while [[ $# -gt 0 ]]; do [[ $1 == -keystore ]] && key=$2; [[ $1 == -file ]] && out=$2; shift; done
if [[ $out ]]; then cp '${dir}/certificate' "$out"; exit "\${FAKE_STATUS:-0}"; else echo key >"$key"; fi
`,
  )
  writeFileSync(join(dir, 'certificate'), CERTIFICATE)
  chmodSync(join(bin, 'keytool'), 0o755)
  const sdk = join(dir, 'sdk/build-tools/37.0.0')
  mkdirSync(sdk, { recursive: true })
  writeFileSync(join(sdk, 'aapt2'), '')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  // Only there when the script failed to refuse it.
  for (const left of ['made-up.p12', 'scripts/made-up.p12']) rmSync(left, { force: true })
})

function score(args, env = {}, input = '') {
  const { status, stdout, stderr } = spawnSync('scripts/score', args, {
    ...{ encoding: 'utf8', input },
    env: { PATH: process.env.PATH, HOME: dir, SCORE_HOME: join(dir, 'home'), JAVA_HOME: join(dir, 'jdk'), ANDROID_HOME: join(dir, 'sdk'), ...env }, // prettier-ignore
  })
  return { status, said: stdout + stderr }
}

test('a key is made once, for this person alone, and its fingerprint is shown', () => {
  const file = join(dir, 'score-app.p12')
  const { status, said } = score(['app-key', file])
  expect(status, said).toBe(0)
  expect(said).toContain(print(CERTIFICATE))
  expect(statSync(file).mode & 0o777).toBe(0o600)
  const called = readFileSync(join(dir, 'called'), 'utf8')
  // keytool asks by itself.
  expect(called).not.toMatch(/pass/)
  expect(called).toMatch(/-groupname secp256r1/)
  // In a pipe the real one would show the password while it is typed.
  expect(readFileSync('scripts/app-key.mjs', 'utf8')).not.toContain("'pipe'")
  const again = score(['app-key', file])
  expect([again.status, readFileSync(join(dir, 'called'), 'utf8')]).toEqual([1, called])
  // The fingerprint can be seen again, and no key is made for that.
  const shown = score(['app-key', 'show', file])
  expect([shown.status, shown.said.includes(print(CERTIFICATE))]).toEqual([0, true])
  expect(readFileSync(join(dir, 'called'), 'utf8').match(/-genkeypair/g)).toHaveLength(1)
  expect(score(['app-key', 'show', join(dir, 'none.p12')]).status).toBe(1)
})

test('without a sure certificate no fingerprint is shown, and it says how to see it without a new key', () => {
  const cases = [
    [Buffer.alloc(0), '0'],
    [CERTIFICATE, '1'],
    [Buffer.from('words'), '0'],
    [certificateOf('rsa'), '0'],
  ]
  for (const [at, [bytes, FAKE_STATUS]] of cases.entries()) {
    const file = join(dir, `key-${at}.p12`)
    writeFileSync(join(dir, 'certificate'), bytes)
    for (const args of [[file], ['show', file]]) {
      const { status, said } = score(['app-key', ...args], { FAKE_STATUS })
      expect(status, said).toBe(1)
      expect(said).not.toMatch(/[0-9a-f]{64}/)
      expect(said).toContain('don’t make a new one')
      expect(said).toContain(`app-key show '${file}'`)
    }
  }
})

test('a link that leads nowhere yet is refused: the key would be written where it points', () => {
  const file = join(dir, 'score-app.p12')
  symlinkSync(join(ROOT, 'scripts/made-up.p12'), file)
  expect(score(['app-key', file]).status).toBe(1)
  expect(existsSync(join(dir, 'called'))).toBe(false)
})

/** The real script in a made-up checkout, whose Gradle hands over an app that is there already. */
function release(name) {
  const root = join(dir, 'checkout')
  const out = join(root, 'apps/android/app/build/outputs/apk/release')
  for (const path of [out, join(root, 'scripts')]) mkdirSync(path, { recursive: true })
  for (const script of ['app-release.mjs', 'app-tools.mjs'])
    copyFileSync(`scripts/${script}`, join(root, 'scripts', script))
  for (const path of ['packages', 'apps/server']) symlinkSync(join(ROOT, path), join(root, path))
  const program = (path, text) => {
    writeFileSync(path, `#!/bin/bash\n${text}\n`)
    chmodSync(path, 0o755)
  }
  program(join(root, 'apps/android/gradlew'), `env >'${dir}/gradle-env'; cp '${ROOT}/${APKS}/${name}.apk' '${out}/app-release.apk'`) // prettier-ignore
  program(join(dir, 'sdk/build-tools/37.0.0/aapt2'), `env >'${dir}/aapt2-env'; echo "package: name='${APP_ID}' versionCode='21' versionName='0.9.21' x"`) // prettier-ignore
  const key = join(dir, 'score-app.p12')
  writeFileSync(key, 'key')
  const { stdout, stderr } = spawnSync('node', [join(root, 'scripts/app-release.mjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, JAVA_HOME: join(dir, 'jdk'), ANDROID_HOME: join(dir, 'sdk'), SCORE_APP_KEYSTORE: key, SCORE_APP_KEYSTORE_PASSWORD: PASSWORD }, // prettier-ignore
  })
  return { said: stdout + stderr, named: join(out, 'score-0.9.21-21.apk') }
}
test('only the build gets the password, and the app is named and its signer shown', () => {
  const { said, named } = release('v2')
  expect(said).toContain(print(CERTIFICATE))
  expect(existsSync(named)).toBe(true)
  expect(readFileSync(join(dir, 'gradle-env'), 'utf8')).toContain(PASSWORD)
  expect(readFileSync(join(dir, 'aapt2-env'), 'utf8')).not.toContain(PASSWORD)
  expect(said).not.toContain(PASSWORD)
})
test('an app that is signed in another way than Score checks is stopped here', () => {
  const { said, named } = release('v2v3')
  expect(said).toContain('isn’t signed in the one way that Score checks')
  expect(said).not.toContain('gh release')
  expect(existsSync(named)).toBe(false)
})

test('a key inside the repository is refused by both, also behind a link', () => {
  const link = join(dir, 'elsewhere')
  symlinkSync(join(ROOT, 'scripts'), link)
  for (const file of [join(ROOT, 'made-up.p12'), join(link, 'made-up.p12')]) {
    const { status, said } = score(['app-key', file])
    expect([status, existsSync(file)]).toEqual([1, false])
    expect(said).toContain('outside Score’s own folder')
  }
  // Any file there will do for a key.
  for (const key of [join(ROOT, 'package.json'), join(link, 'score')]) {
    const { status, said } = score(['app-release'], { SCORE_APP_KEYSTORE: key }, `${PASSWORD}\n`)
    expect(status).toBe(1)
    expect(said).toContain('outside Score’s own folder')
    expect(said).not.toContain('Password')
  }
  expect(existsSync(join(dir, 'called'))).toBe(false)
})

test('what is missing is said before the password is asked for, and without one nothing is built', () => {
  const key = join(dir, 'score-app.p12')
  writeFileSync(key, 'key')
  for (const [env, words] of [
    [{ JAVA_HOME: '' }, 'JAVA_HOME'],
    [{ ANDROID_HOME: '' }, 'ANDROID_HOME'],
    [{}, 'SCORE_APP_KEYSTORE'],
    [{ SCORE_APP_KEYSTORE: join(dir, 'none.p12') }, 'There is no key'],
  ]) {
    const { status, said } = score(['app-release'], env, `${PASSWORD}\n`)
    expect(status).toBe(1)
    expect(said).toContain(words)
    expect(said).not.toContain('Password')
  }
  const { status, said } = score(['app-release'], { SCORE_APP_KEYSTORE: key })
  expect([status, said.includes('No password was typed')]).toEqual([1, true])
})

test('nothing of it publishes, and no password is an argument or is printed', () => {
  const all = ['app-key', 'app-release', 'app-tools'].map((name) => readFileSync(`scripts/${name}.mjs`, 'utf8')).join('\n') // prettier-ignore
  const started = [...all.matchAll(/spawnSync\(\s*([\w(]+)/g)].map(([, what]) => what)
  expect(started.sort()).toEqual(['aapt2', 'join(ANDROID', 'keytool(', 'keytool('])
  expect(all).not.toMatch(/\bexec(?:File)?(?:Sync)?\(|\bfetch\(|storepass|keypass/)
  // Of the word itself the code only asks whether it is there.
  expect(all).not.toMatch(/\$\{password|[,[(] *password *[,\])]/)
})

test('the app and Score count alike', () => {
  const text = readFileSync('apps/android/gradle.properties', 'utf8')
  const of = (name) => new RegExp(`^${name.replace('.', '\\.')}=(.+)$`, 'm').exec(text)?.[1]
  expect(of('score.applicationId')).toBe(APP_ID)
  // An app of this very repository always runs with the Score of it.
  expect(Number(of('score.needs'))).toBeGreaterThan(0)
  expect(Number(of('score.needs'))).toBeLessThanOrEqual(APP_LEVEL)
})
