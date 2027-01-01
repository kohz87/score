import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// What `scripts/score app-key` and `app-release` share.

export const ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)))

export function stop(message) {
  console.error(message)
  process.exit(1)
}
/** A word as a shell takes it, for the commands that are shown. */
export const quoted = (word) => `'${word.replaceAll("'", "'\\''")}'`
/** From the JDK that JAVA_HOME names, as for every build of the app (apps/android/README.md). */
export function keytool() {
  const path = join(process.env.JAVA_HOME ?? '', 'bin', 'keytool')
  return process.env.JAVA_HOME && existsSync(path)
    ? path
    : stop('Say where Java is first: export JAVA_HOME=/path/to/jdk')
}
/** Links are followed first: the key must really lie outside. */
export function whyNoKeyFile(file) {
  const folder = dirname(file)
  if (!existsSync(folder)) return `There is no folder ${folder}.`
  const real = existsSync(file) ? realpathSync(file) : join(realpathSync(folder), basename(file))
  return real.startsWith(ROOT + sep)
    ? 'Your signing key must lie outside Score’s own folder, or it could get to GitHub. Choose another folder.'
    : null
}
