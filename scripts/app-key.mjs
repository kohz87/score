// The owner's signing key for the phone app (decision 282), made once: `scripts/score app-key <file>`. `app-key show <file>` only shows its
// fingerprint again. keytool itself asks for the password, so this script never sees it. The fingerprint is public and goes into the repository.
import { spawnSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { keytool, quoted, stop, whyNoKeyFile } from './app-tools.mjs'

const args = process.argv.slice(2)
const show = args[0] === 'show'
const [file, ...more] = show ? args.slice(1) : args
if (!file || more.length || !isAbsolute(file) || !/\.p12$/.test(file))
  stop('Name the file with its whole path: scripts/score app-key /a/safe/folder/score-app.p12')
const on = ['-keystore', file, '-alias', 'score']
const again = `scripts/score app-key show ${quoted(file)}`

if (show) {
  if (!existsSync(file)) stop(`There is no key at ${file}.`)
} else makeKey()
const print = fingerprint()
if (!print)
  stop(`
The fingerprint couldn’t be read, most often because of a mistyped password. Your key is in ${file}: keep it, and don’t make a new one.
This shows the fingerprint: ${again}`)
if (!show)
  console.log(`
Your key is in ${file}
1. Copy that file to a second place, such as a USB stick, and keep the password in your password manager. Whoever has both can make
   apps that your phone takes for real; without them no app can follow the one on your phone.
2. Put this fingerprint into apps/server/src/domain/app-updates/key.ts as APP_KEY. It is public; the key and the password never
   go into the repository or to GitHub. To see it again: ${again}`)
console.log(`\n${print}\n`)

function makeKey() {
  // Also a link that leads nowhere yet: the key would be written where it points.
  if (lstatSync(file, { throwIfNoEntry: false }))
    stop(
      `${file} is there already. A key is made once; nothing was changed. This shows its fingerprint: ${again}`,
    )
  const problem = whyNoKeyFile(file)
  if (problem) stop(problem)
  // Readable for this person alone.
  process.umask(0o077)
  console.log(
    'keytool asks for a new password (at least 6 signs; nothing shows while you type), twice.',
  )
  const made = spawnSync(
    keytool(),
    [
      ...['-genkeypair', '-storetype', 'PKCS12', ...on, '-keyalg', 'EC', '-groupname', 'secp256r1'],
      ...['-sigalg', 'SHA256withECDSA', '-validity', '10000', '-dname', 'CN=Score'],
    ],
    { stdio: 'inherit' },
  )
  if (made.status !== 0 || !existsSync(file)) stop('No key was made.')
  console.log('Once more, to read its certificate.')
}

/** Null when it isn't certain: keytool can leave an empty file behind when the password was wrong or left out. */
function fingerprint() {
  // Into a file: with its output in a pipe keytool would show the password while it is typed.
  const folder = mkdtempSync(join(tmpdir(), 'score-app-key-'))
  const out = join(folder, 'certificate')
  try {
    const { status } = spawnSync(keytool(), ['-exportcert', ...on, '-file', out], {
      stdio: 'inherit',
    })
    if (status !== 0) return null
    const { raw, publicKey } = new X509Certificate(readFileSync(out))
    return publicKey.asymmetricKeyDetails?.namedCurve === 'prime256v1'
      ? createHash('sha256').update(raw).digest('hex')
      : null
  } catch {
    return null
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
