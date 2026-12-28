import { posix } from 'node:path'
import { globMatches } from '../../score/tools/gate-rules.ts'

// What nobody is asked about (RT.CC-11): the folders and files that `claudeDenyRules` keeps from the program's own file tools,
// and the settings that decide what the program asks at all: a yes to one of those would end all asking. For a path this is
// exact; in a command it finds what is written there, also in quotes, as `~`, `$HOME`, a relative path or with `*`. What a
// script works out by itself no text shows, so the card says that Score can't see everything.

export interface Kept {
  /** Whole folders, absolute. */
  folders: readonly string[]
  /** Patterns of files, absolute. */
  files: readonly string[]
  /** Folders and files that may be read but not written: the program's own settings. */
  settings: readonly string[]
  home: string
  /** The copy of the project that one of the program's own agents works in: below `.claude`, and yet no setting. */
  copy?: string
  /** Where a path leads through links; the path itself when that can't be told. */
  real(this: void, path: string): string
}

/**
 * The same in any folder. All of `.claude`: a skill (`allowed-tools`), a command and a sub-agent (`permissionMode`) in it bring
 * rights of their own, and 2.1.355 then runs what they allow without a question (lead's try, 24 December 2026).
 */
const PROJECT_SETTINGS = ['.claude', '.mcp.json', '.codex'] as const
/** As patterns below any folder, for the program's own rules. */
export const PROJECT_SETTINGS_BELOW = PROJECT_SETTINGS.flatMap((one) =>
  one.endsWith('.json') ? [`/**/${one}`] : [`/**/${one}`, `/**/${one}/**`],
)

const COPIES = 'worktrees'
/**
 * The same with one gap, for long work: the copies in which the program's own agents work are in `.claude/worktrees`. A copy's
 * own settings are closed as everywhere. A "deny" has no exceptions, so this names every other name, letter by letter.
 */
export const PROJECT_SETTINGS_BUT_COPIES = [
  ...PROJECT_SETTINGS_BELOW.filter((one) => !one.includes('/.claude')),
  ...[
    ...[...COPIES].map((letter, i) => `${COPIES.slice(0, i)}[!${letter}]*`),
    ...[...COPIES].slice(1).map((_, i) => COPIES.slice(0, i + 1)),
    `${COPIES}?*`,
  ].flatMap((one) => [`/**/.claude/${one}`, `/**/.claude/${one}/**`]),
]

const WILD = /[*?[]/
/** A set of letters in brackets counts as any one letter: these rules only ever refuse, so the wider reading counts. */
const letters = (text: string): string[] => [...text.replace(/\[[^\]]*\]/g, '?').toLowerCase()]
const fits = (one: string, other: string): boolean =>
  one.toLowerCase() === other.toLowerCase() ||
  (WILD.test(one) && globMatches(letters(one), letters(other))) ||
  (WILD.test(other) && globMatches(letters(other), letters(one)))

/** Whether the path is what `kept` names, or in it. Both may have wildcards; `**` at the end is everything below. */
function under(names: readonly string[], kept: string): boolean {
  const keeps = kept.replace(/\/(?:\*\*)?$/, '').split('/')
  return names.length >= keeps.length && keeps.every((name, i) => fits(names[i]!, name))
}

/** `*` alone never means a file that begins with a dot. */
const isEnvName = (name: string): boolean =>
  /^\.env/i.test(name) || (/^[.?[]/.test(name) && WILD.test(name) && fits(name, '.env'))

const isProjectSetting = (names: readonly string[]): boolean =>
  names.some((name) => name.startsWith('.') && PROJECT_SETTINGS.some((one) => fits(name, one)))

export type Use = 'read' | 'write' | 'command'

function keptAbsolute(path: string, kept: Kept, use: Use): boolean {
  const names = path.split('/')
  const { copy } = kept
  const inCopy = copy !== undefined && path.startsWith(`${copy}/`)
  const holds = (one: string) => under(names, one)
  if (names.some(isEnvName) || kept.folders.some(holds) || kept.files.some(holds)) return true
  return (
    use !== 'read' &&
    (kept.settings.some(holds) ||
      isProjectSetting(inCopy ? path.slice(copy.length).split('/') : names))
  )
}

/** `~` is the person's home, for what is judged and for what the card shows. */
export const wholePath = (path: string, folder: string, home: string): string =>
  posix.resolve(folder, path === '~' || path.startsWith('~/') ? home + path.slice(1) : path)

/** `../../x` as it reads from each folder below too: the program may have gone there. */
function fromBelow(path: string, folder: string): string[] {
  const normal = posix.normalize(path)
  const ups = /^(?:\.\.(?:\/|$))+/.exec(normal)?.[0]
  if (ups === undefined) return []
  const rest = normal.slice(ups.length)
  const count = Math.min(ups.split('..').length - 1, folder.split('/').length)
  return Array.from({ length: count }, (_, up) =>
    posix.resolve(folder, ...Array<string>(up).fill('..'), rest),
  )
}

/** Whether a tool that works on files would touch something of it. */
export function keptPath(path: string, folder: string, kept: Kept, use: Use = 'write'): boolean {
  const whole = wholePath(path, folder, kept.home)
  return [whole, kept.real(whole), ...fromBelow(path, folder)].some((one) =>
    keptAbsolute(one, kept, use),
  )
}

/** More words than this in one command are looked at as they are, not followed through links. */
const MAX_FOLLOWED = 500

/** A command may go somewhere first (`cd ~ && cat …`, `git -C ~ …`), so each folder it names counts as a place to start. */
const MAX_PLACES = 50
/** `cd` alone goes home. */
const GOES_HOME = /\b(?:cd|pushd)\s*(?:$|[;&|)\n])/
const GOES = /(?:\b(?:cd|pushd)|\s-C)\s+(?:-\S+\s+)*([^\s;|&<>()`-][^\s;|&<>()`]*)/g

const wordsOf = (text: string): string[] =>
  text.split(/[\s;|&<>()=:,`{}]+/).filter((word) => word !== '')

/** The first word of the command that names something of it; null when none does. */
export function keptInCommand(command: string, folder: string, kept: Kept): string | null {
  const plain = command
    .replace(/\\\n/g, '')
    .replace(/["'\\]/g, '')
    .replace(/\$\{HOME\}|\$HOME\b/g, () => kept.home)
  // `~/.s{s,x}h` is several names at once, so the part in braces may be anything.
  const braces = plain.replace(/\{[^{}\s]*\}/g, '*').replace(/\{[^{}\s]*\}/g, '*')
  const words = new Set([...wordsOf(plain), ...(braces === plain ? [] : wordsOf(braces))])
  // `-f/some/path` is an option and a path in one word.
  for (const word of [...words])
    if (/^-[^/]*\//.test(word)) words.add(word.slice(word.indexOf('/')))
  const named = [
    ...[...plain.matchAll(GOES)].map((one) => one[1]!),
    ...[...words].filter((word) => /^~|\//.test(word) || word === '..'),
  ]
  if (GOES_HOME.test(plain)) named.unshift('~')
  const places = [
    ...new Set(named.slice(0, MAX_PLACES).map((word) => wholePath(word, folder, kept.home))),
  ]
  const found = (path: string) => keptAbsolute(path, kept, 'command')
  let followed = 0
  for (const word of words) {
    if (!/[/.~*?[]/.test(word)) continue
    const whole = wholePath(word, folder, kept.home)
    if (found(whole) || fromBelow(word, folder).some(found)) return word
    // `*` at the beginning is what every build script writes, and never means a name that begins with a dot.
    if (!/^[*?]/.test(word)) {
      if (places.some((place) => found(wholePath(word, place, kept.home)))) return word
      // Home counts also when nothing says so, but not for its settings: a project has a `.codex` too.
      if (keptAbsolute(wholePath(word, kept.home, kept.home), kept, 'read')) return word
    }
    followed += 1
    if (followed <= MAX_FOLLOWED && found(kept.real(whole))) return word
  }
  return null
}
