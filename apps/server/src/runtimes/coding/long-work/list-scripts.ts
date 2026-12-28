import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readInBox } from './list-forms.ts'

// `npm run x` on the list "Commands without asking" (decision 245): the script has to stand in the folder's own package.json, and
// neither its name nor what it starts may be a release. It is read when it is added and again each time it would be allowed. What
// a script starts in turn isn't followed; the page says so.

const MANAGERS = /^(?:npm|pnpm|yarn|bun)$/
const PACKAGE_MAX = 1024 * 1024
/** `publ`, `rel` and `depl` as well: short for what always asks. */
const ALWAYS_ASKS = ['publish', 'release', 'deploy', 'push', 'delete', 'destroy']
const shortFor = (word: string) =>
  word.length >= 3 && ALWAYS_ASKS.some((one) => one.startsWith(word) || word.startsWith(one.slice(0, 4))) // prettier-ignore
const LEADS_OUT =
  /\b(?:publish|unpublish|release-it|semantic-release|np|deploy)\b|\bgit\b[^;&|]*\b(?:push|merge|tag)\b|\bgh\b[^;&|]*\brelease\b/i

function scriptsIn(folder: string): Record<string, unknown> | null {
  try {
    const path = join(folder, 'package.json')
    if (statSync(path).size > PACKAGE_MAX) return null
    const { scripts } = JSON.parse(readFileSync(path, 'utf8')) as { scripts?: unknown }
    return typeof scripts === 'object' && scripts !== null
      ? (scripts as Record<string, unknown>)
      : {}
  } catch {
    return null
  }
}

/** The script that it runs, or null: it runs none. */
function scriptOf(command: string): string | null {
  const [program = '', ...args] = command.split(' ')
  if (!MANAGERS.test(program.slice(program.lastIndexOf('/') + 1))) return null
  const at = args.findIndex((arg) => arg === 'run' || arg === 'run-script')
  if (at >= 0) return args[at + 1] ?? ''
  if (args.some((arg) => arg === 'test' || arg === 't')) return 'test'
  return args.includes('start') ? 'start' : null
}

/** Why it can't be on the list for this folder as it is now, in a sentence; null: nothing against it. `inBox`: as in `listRefusal`. */
export function scriptRefusal(command: string, folder: string, inBox = false): string | null {
  const name = scriptOf(command)
  if (name === null) return null
  const scripts = scriptsIn(folder)
  if (scripts === null || !Object.hasOwn(scripts, name))
    // Without one, `npm test` starts nothing.
    return name === 'test' ? null : `The package.json of this folder has no script “${name}”.`
  const read = inBox ? readInBox : (text: string) => text
  const words = read(name)
    .toLowerCase()
    .split(/[^a-z]+/)
  const starts = [`pre${name}`, name, `post${name}`].map((one) => read(String(scripts[one] ?? '')))
  if (words.some(shortFor) || starts.some((line) => LEADS_OUT.test(line)))
    return `The script “${name}” looks like a release or a push${inBox ? '' : ', so it asks you each time'}.`
  return null
}
