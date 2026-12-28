import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readInBox } from './list-forms.ts'

// `npm run x` on the lists of commands (decision 245): the script has to stand in the folder's own package.json, and neither its
// name nor what it starts may be a release or a push, also in the scripts that go before and after it or that it calls there. It
// is read when it is added and again in the very folder it runs in, right before each run. Not followed: a script in another
// folder's package.json, and what a program does; the page says that an allowed command can do anything.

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

/** What npm runs around an install, by itself. */
const INSTALLS = [
  ...['preinstall', 'install', 'postinstall', 'prepublish', 'dependencies'],
  ...['preprepare', 'prepare', 'postprepare'],
]
/** These start scripts by their names. */
const CALLS =
  /\b(?:npm|npx|pnpm|yarn|bun|bunx|corepack|npm-run-all2?|run-s|run-p|run-z|concurrently|conc|wireit|turbo|nx|lerna)\b|--run\b/

/** The script that it runs, those of an install, or null: it runs none. */
function scriptsOf(command: string): string | readonly string[] | null {
  const [program = '', ...args] = command.split(' ')
  if (!MANAGERS.test(program.slice(program.lastIndexOf('/') + 1))) return null
  const at = args.findIndex((arg) => arg === 'run' || arg === 'run-script')
  if (at >= 0) return args[at + 1] ?? ''
  if (args.some((arg) => arg === 'test' || arg === 't')) return 'test'
  if (args.includes('start')) return 'start'
  return args.some((arg) => /^(?:ci|i|install)$/.test(arg)) ? INSTALLS : null
}

/** The scripts that a line may call: every one whose name is a word of it, also as `npm:x` or `build:*`. Too many rather than too few. */
function calledIn(line: string, names: readonly string[]): string[] {
  if (!CALLS.test(line)) return []
  const words = line.split(/[\s"'`;&|(){},=\\]+/).map((word) => word.replace(/^(?:npm|pnpm|yarn|bun|node):/, '')) // prettier-ignore
  return names.filter((name) =>
    words.some((word) => {
      const start = word.indexOf('*')
      return start < 0 ? word === name : name.startsWith(word.slice(0, start))
    }),
  )
}

/** Why it can't run in this folder as it is now, in a sentence; null: nothing against it. `inBox`: as in `listRefusal`. */
export function scriptRefusal(command: string, folder: string, inBox = false): string | null {
  const asked = scriptsOf(command)
  if (asked === null) return null
  const scripts = scriptsIn(folder)
  const isNamed = typeof asked === 'string'
  if (isNamed && (scripts === null || !Object.hasOwn(scripts, asked)))
    // Without one, `npm test` starts nothing.
    return asked === 'test' ? null : `The package.json of this folder has no script “${asked}”.`
  const all = scripts ?? {}
  const names = Object.keys(all)
  const read = inBox ? readInBox : (text: string) => text
  const never = inBox ? 'Score doesn’t run that.' : 'Score never lets that run without asking you.'
  const seen = new Set<string>(isNamed ? [asked] : asked)
  // A set also gives what is added while it is gone through.
  for (const name of seen) {
    const around = [`pre${name}`, name, `post${name}`].filter((one) => Object.hasOwn(all, one))
    const lines = around.map((one) => String(all[one]))
    const isRelease = (isNamed || !INSTALLS.includes(name)) && read(name).toLowerCase().split(/[^a-z]+/).some(shortFor) // prettier-ignore
    if (isRelease || lines.some((line) => LEADS_OUT.test(read(line))))
      return isNamed && name === asked
        ? `The script “${name}” looks like a release or a push. ${never}`
        : `It starts the script “${name}”, which looks like a release or a push. ${never}`
    // One that stands around another may have hooks of its own when it is called by its name.
    for (const line of lines) for (const called of calledIn(line, names)) seen.add(called)
  }
  return null
}
