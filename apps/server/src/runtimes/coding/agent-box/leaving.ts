import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { split } from '../../../domain/engine/command-check/split.ts'
import { isInside } from '../../../workspace/policy.ts'
import { realOf } from '../asks/files.ts'

// What of a Claude Code's calls stays in the box, and what would leave it (decision 266). Read by the hook and by Score.

type Input = Readonly<Record<string, unknown>>
const isInput = (value: unknown): value is Input =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Tools that hand a command to the program's shell. */
export const runsCommand = (tool: string): boolean => tool === 'Bash' || tool === 'Monitor'

/** The parameter that Claude Code itself has for this, and tells its model about. */
export const LEAVE = 'dangerouslyDisableSandbox'
export const asksToLeave = (tool: string, input: unknown): boolean =>
  runsCommand(tool) && isInput(input) && input[LEAVE] === true

/** The tools that only read files, and the field with the place. */
const READERS: Readonly<Record<string, string>> = {
  ...{ Read: 'file_path', NotebookRead: 'notebook_path', LS: 'path', Glob: 'path', Grep: 'path' },
  LSP: 'filePath',
}
export const isReader = (tool: string): boolean => Object.hasOwn(READERS, tool)

export interface Place {
  /** The real folder of the turn. */
  folder: string
  cwd: string
  /** What the program keeps for this very folder, or Score gave it. */
  own: readonly string[]
  home: string
}

/** Where a reading tool would look; null: it isn't one, or nobody can say where. */
export function readPlaces(
  tool: string,
  input: unknown,
  { cwd, home }: Pick<Place, 'cwd' | 'home'>,
): string[] | null {
  if (!isReader(tool) || !isInput(input)) return null
  const given = input[READERS[tool]!] ?? input['file_path']
  const whole = (path: string, from: string) =>
    resolve(from, path === '~' || path.startsWith('~/') ? home + path.slice(1) : path)
  const place = typeof given === 'string' && given !== '' ? whole(given, cwd) : cwd
  const pattern = tool === 'Glob' ? input['pattern'] : tool === 'Grep' ? input['glob'] : undefined
  // `/etc/*` and `../*` begin somewhere else than in the folder.
  const start = typeof pattern === 'string' ? pattern.split(/[*?[{]/)[0]! : ''
  const goes =
    typeof pattern === 'string' &&
    (/^[/~]/.test(pattern) || /(?:^|\/|[{,])\.\.(?:\/|$)/.test(pattern))
  return goes
    ? [place, whole(/\.\./.test(start) || /^[/~]/.test(start) ? start : '..', place)]
    : [place]
}

export function readsOutside(tool: string, input: unknown, at: Place): boolean {
  const places = readPlaces(tool, input, at)
  return places !== null && places.some((place) => !isAtHome(realOf(place), at))
}
export const isAtHome = (real: string, { folder, own }: Pick<Place, 'folder' | 'own'>): boolean =>
  [folder, ...own].some((one) => isInside(one, real))

const MANAGERS: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries({
    npm: 'install i in ci add update up upgrade install-test it create init dedupe audit outdated view info',
    pnpm: 'install i add update up upgrade dlx create fetch outdated audit',
    yarn: 'install add up upgrade dlx create',
    bun: 'install i add update x create',
  }).map(([name, words]) => [name, new Set(words.split(' '))]),
)
const BY_WORDS = new RegExp(
  `(?:^|[\\s;&|(])(?:${Object.entries(MANAGERS)
    .map(([name, words]) => `${name}\\s+(?:${[...words].join('|')})`)
    .join('|')})(?=$|[\\s;&|)])`,
)
const RUNS_ONE = new Set(['npx', 'pnpx', 'bunx'])

/**
 * Whether a command can only work with packages from the registry. Of one that Score can't take apart its words count: a card too
 * many is better than a command that asks to leave the box for want of packages.
 */
export function wantsPackages(command: string, folder: string): boolean {
  let programs: ReturnType<typeof split>['programs'] = []
  try {
    programs = split(command).programs
  } catch {
    // Its words say what can be said.
  }
  if (programs.length === 0 || programs.some(({ name }) => name === null))
    if (BY_WORDS.test(command)) return true
  const has = (name: string) => existsSync(join(folder, 'node_modules', '.bin', name))
  return programs.some(({ name, args }) => {
    if (name === null) return false
    const words = args.filter((arg) => !arg.startsWith('-'))
    const [does = ''] = words
    if (RUNS_ONE.has(name)) return does !== '' && !has(does)
    if (!Object.hasOwn(MANAGERS, name)) return false
    if (name === 'npm' && (does === 'exec' || does === 'x'))
      return words[1] !== undefined && !has(words[1])
    if (args.includes('--offline')) return false
    return MANAGERS[name]!.has(does) || (name === 'yarn' && args.length === 0)
  })
}
