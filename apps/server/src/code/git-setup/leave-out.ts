import path from 'node:path'
import { ignoreRules, isIgnored, type IgnoreChain } from '../../workspace/ignore-rules.ts'
import { isBlockedName } from '../../workspace/policy.ts'

// What stays out of the first version of a folder (decision 258) by its name, and the ignore list that keeps it out. Pure. By what is
// in a file: `passwords.ts`.

export type Why = 'shape' | 'key' | 'password' | 'packages' | 'again' | 'ignored' | 'large' | 'link' | 'repository' | 'name' | 'unread' // prettier-ignore

const SAVABLE: ReadonlySet<Why> = new Set(['key', 'password', 'ignored', 'link'])
/** Files that hold nothing but keys. */
const KEY_FILES = '*.pem *.key *.p12 *.pfx *.jks *.keystore *.kdbx *.ppk id_rsa* id_ed25519* id_ecdsa* id_dsa*' // prettier-ignore
const KEYS = `.env* *.env ${KEY_FILES} auth.json .netrc _netrc .pgpass .pypirc *.htpasswd htpasswd .git-credentials token.txt` // prettier-ignore
/** Examples of an env file belong to a project, and are no secret by their name. */
const EXAMPLES = '.env*.example .env*.sample .env*.template .env*.dist .env*.tpl example.env sample.env template.env *.example.env *.sample.env *.template.env' // prettier-ignore
const NOT_EXAMPLES = EXAMPLES.split(' ').map((glob) => `!${glob}`)
const PACKAGES = 'node_modules bower_components .pnpm-store .venv'
const AGAIN =
  '.next .nuxt .turbo .cache .parcel-cache .gradle __pycache__ *.pyc .DS_Store Thumbs.db'
const lines = (globs: string) => globs.split(' ').join('\n')
/** What says that a folder of this name is what it seems, beside it or in it. */
const TELLS: Readonly<Record<string, string[]>> = {
  node_modules: ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock'],
  bower_components: ['bower.json'],
  '.venv': ['.venv/pyvenv.cfg'],
}
const isOfFile = (glob: string) => ['*.pyc', '.DS_Store', 'Thumbs.db'].includes(glob)
const made = `${PACKAGES} ${AGAIN}`.split(' ')
/** The same for a copy that is removed (`git/box-lost.ts`): only what is on this list goes without a word. */
export const MADE_AGAIN = {
  files: made.filter(isOfFile),
  folders: {
    ...Object.fromEntries(made.filter((glob) => !isOfFile(glob)).map((name) => [name, TELLS[name] ?? []])), // prettier-ignore
    target: ['Cargo.toml'],
  } as Record<string, string[]>,
}

/** The ignore list of a folder that had none. What stays out by its name does so by these very lines. */
export const IGNORE_LIST = `# Files that may hold keys or passwords
${lines(KEYS)}
${NOT_EXAMPLES.join('\n')}

# Packages, and what can be made again
${lines(PACKAGES)}
${lines(AGAIN)}
`
const chainOf = (text: string): IgnoreChain => [{ above: 0, rules: ignoreRules(text) }]
const BY_NAME = [['key', chainOf(lines(KEYS))], ['packages', chainOf(lines(PACKAGES))], ['again', chainOf(lines(AGAIN))]] as const // prettier-ignore

const keyFiles = chainOf(lines(KEY_FILES))
const examples = chainOf(lines(EXAMPLES))
export const isExample = (name: string): boolean => isIgnored(examples, [name], false)
/**
 * Whether the person may have it saved all the same. Not a real key or a file of keys, nor what a program makes again, nor what Git
 * can't take.
 */
export const canSave = (why: Why, name: string): boolean =>
  SAVABLE.has(why) &&
  !(why === 'key' && isIgnored(keyFiles, [path.posix.basename(name).toLowerCase()], false))

/** Words for people, where a name says what is in it. In a program such a name is only a word. */
const PAPERS = new Set(['', '.txt', '.md', '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties', '.xml', '.csv', '.xls', '.xlsx', '.ods', '.doc', '.docx', '.odt', '.pdf', '.rtf']) // prettier-ignore
const PAPER =
  /(?:^|[-_. ])(?:(passwords?|passwd|passcodes?)|credentials?|secrets?|api[-_ ]?keys?)(?:[-_ ]?\d+)*$/i

/** Signs that a Mac doesn't see in a name. */
const UNSEEN = /[\u{200c}-\u{200f}\u{202a}-\u{202e}\u{206a}-\u{206f}\u{feff}]/gu
/** Names that are `.git` on some computer, or a link that would be its list of modules: Git saves none of them, and says nothing. */
export const isNeverSaved = (name: string, isLink: boolean): boolean => {
  const seen = name.replace(UNSEEN, '')
  return (
    /(?:^|\\)(?:\.git|git~1)[. ]*(?:$|[\\:])/i.test(seen) ||
    (isLink && /^(?:\.gitmodules|gitmod~|gi7)/i.test(seen))
  )
}

/** By its name alone; `beside`: the names in its folder. Null: its name says nothing. */
export function whyByName(
  name: string,
  isFolder: boolean,
  beside: ReadonlySet<string>,
): Why | null {
  if (!isFolder && isExample(name)) return null
  if (isBlockedName(name)) return 'key'
  for (const [why, chain] of BY_NAME) if (isIgnored(chain, [name], isFolder)) return why
  if (isFolder) return name === 'target' && beside.has('Cargo.toml') ? 'again' : null
  const end = path.extname(name).toLowerCase()
  const found = PAPERS.has(end) ? PAPER.exec(name.slice(0, name.length - end.length)) : null
  return found && (found[1] === undefined ? 'key' : 'password')
}

/** The line of an ignore list for exactly this path. A sign that no line can hold is any one sign. */
export function lineFor(name: string): string {
  const safe = name
    .replace(/[\\*?[\]]/g, '\\$&')
    .replace(/\p{Cc}/gu, '?')
    .replace(/ +$/, (spaces) => '\\ '.repeat(spaces.length))
  return `/${safe}`
}

export interface Out {
  path: string
  isFolder: boolean
  why: Why
  /** By the folder's own rules, so nothing has to be written for it. */
  isKept: boolean
  /** The lists in the folders between: each of them comes before the one that Score writes. */
  below: IgnoreChain
}

/**
 * What has to stand at the end of the ignore list, so that everything left out stays out: `now` is the list, null for none; `exclude`:
 * the rules of the repository itself. `add` null: nothing. What somebody wrote stays, byte for byte. `loose`: what a rule of another
 * list lets in again all the same.
 */
export async function addToList(
  now: Buffer | null,
  out: readonly Out[],
  exclude: IgnoreChain,
  pause: () => Promise<void> | void = () => undefined,
): Promise<{ add: string | null; loose: Set<string> }> {
  const before = now ?? Buffer.alloc(0)
  const old = before.toString('latin1')
  const end = old.includes('\r\n') && !/(?<!\r)\n/.test(old) ? '\r\n' : '\n'
  const known = new Set(old.split(/\r?\n/).map((line) => line.trim()))
  const all = IGNORE_LIST.split('\n').filter((line) => line && !line.startsWith('#'))
  // An example is only let in again where a line of Score's own would take it, and then after that line.
  const general = all.filter((line) =>
    line.startsWith('!')
      ? !known.has(line.startsWith('!.env') ? '.env*' : '*.env')
      : !known.has(line),
  )
  const added =
    now === null
      ? IGNORE_LIST
      : general.length > 0
        ? `${old === '' ? '' : '\n'}# Added by Score\n${general.join('\n')}\n`
        : ''
  const start = old === '' || old.endsWith('\n') ? '' : '\n'
  /** What such a list doesn't keep out. */
  const missedBy = async (text: string) => {
    const list = { above: 0, rules: ignoreRules(Buffer.concat([before, Buffer.from(text)])) }
    const missed: string[] = []
    for (const { path: name, isFolder, isKept, below } of out) {
      // The folder's own rules keep it out, unless a line for examples comes after them.
      if (isKept && !isExample(path.posix.basename(name))) continue
      if (!isUnder([...exclude, list, ...below], name, isFolder)) missed.push(name)
      await pause()
    }
    return missed
  }
  const own = (await missedBy(start + added)).map(lineFor)
  if (now !== null && added === '' && own.length === 0) return { add: null, loose: new Set() }
  const last = own.length > 0 ? `\n# Left out of the first version\n${own.join('\n')}\n` : ''
  const add = (start + added + last).replaceAll('\n', end)
  return { add, loose: new Set(own.length > 0 ? await missedBy(add) : []) }
}
/** By a rule for it or for a folder above it. */
export function isUnder(chain: IgnoreChain, name: string, isFolder: boolean): boolean {
  const parts = name.split('/')
  return parts.some((_, n) =>
    isIgnored(
      // A list speaks of what lies below its folder only.
      chain.filter(({ above }) => above <= n),
      parts.slice(0, n + 1),
      n < parts.length - 1 || isFolder,
    ),
  )
}
