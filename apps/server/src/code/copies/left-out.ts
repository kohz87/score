import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { isInside } from '../../workspace/policy.ts'

// What a coding program would find when it works in the project, and doesn't find in its copy (decision 239): instructions, rules
// and settings in the folders above the project, those in it that the main branch doesn't have, and what the program remembers of
// the project. Only names are looked at, and nothing here copies any of it.

export interface LeftOut {
  /** `memory`: a folder that Claude Code keeps for the project's path. It starts without it in the copy. */
  kind: 'instructions' | 'rules' | 'settings' | 'checks' | 'submodules' | 'memory'
  /** `above`: in a folder above the project; `project`: in it; `person`: in the person's own settings. */
  where: 'above' | 'project' | 'person'
  /** Whole. A file or a folder. */
  path: string
}

const NAMES: Readonly<Record<string, LeftOut['kind']>> = {
  'AGENTS.md': 'instructions',
  'AGENTS.override.md': 'instructions',
  'CLAUDE.md': 'instructions',
  'CLAUDE.local.md': 'instructions',
  '.claude/CLAUDE.md': 'instructions',
  '.claude/rules': 'rules',
  '.claude/skills': 'instructions',
  '.claude/agents': 'instructions',
  '.claude/commands': 'instructions',
  '.claude/hooks': 'checks',
  '.claude/settings.json': 'settings',
  '.claude/settings.local.json': 'settings',
  '.codex/config.toml': 'settings',
  '.mcp.json': 'settings',
}
/** In the person's home folder these are their own, for every folder, and are read for a copy too. */
const PERSONS = /^\.(?:claude|codex)\//
/** By their use never committed. */
const LOCAL = /\.local\.(?:md|json)$/
/** So many are listed, and so many names looked at. */
const MISSING_MAX = 300
const LOOKED_MAX = 5000
/** Single files before folders, so that no large folder hides them. */
const FILES_FIRST = Object.keys(NAMES).sort(
  (a, b) => Number(path.extname(a) === '') - Number(path.extname(b) === ''),
)
/** The names in a project's first folder that any of these lie under. */
export const LOADED_FROM = [...new Set(FILES_FIRST.map((name) => name.split('/')[0]!))]

const has = (file: string): Promise<boolean> =>
  lstat(file).then(
    () => true,
    () => false,
  )

/** `.claude` itself, when it is a link, counts as settings. */
const kindOf = (name: string): LeftOut['kind'] =>
  Object.entries(NAMES).find(([known]) => name === known || name.startsWith(`${known}/`))?.[1] ??
  'settings'

export interface Missing {
  names: string[]
  /** There may be more than these. */
  more: boolean
}
/** What a coding program reads by itself in the project, but for what `isIn` says the copy has. No link is followed. */
export async function missingOf(
  source: string,
  isIn: (name: string) => boolean | Promise<boolean>,
): Promise<Missing> {
  const names: string[] = []
  let [looked, more] = [0, false]
  const walk = async (name: string): Promise<void> => {
    if (more) return
    const at = path.join(source, name)
    const st = await lstat(at).catch(() => null)
    if (st === null) return
    looked += 1
    if (looked > LOOKED_MAX) more = true
    else if (st.isDirectory()) {
      const entries = await readdir(at).catch(() => [])
      for (const entry of entries.sort()) await walk(`${name}/${entry}`)
    } else if (!(await isIn(name))) {
      if (names.length < MISSING_MAX) names.push(name)
      else more = true
    }
  }
  const links = new Set<string>()
  for (const top of LOADED_FROM)
    if ((await lstat(path.join(source, top)).catch(() => null))?.isSymbolicLink()) links.add(top)
  for (const top of links) await walk(top)
  for (const name of FILES_FIRST) if (!links.has(name.split('/')[0]!)) await walk(name)
  return { names, more }
}
export const missingIn = (source: string, copy: string): Promise<Missing> =>
  missingOf(source, (name) => has(path.join(copy, name)))
/** `tracked`: what the main branch has; null: nobody could ask Git, and only what is local by its name is sure. */
export async function missingFrom(
  source: string,
  tracked: ReadonlySet<string> | null,
): Promise<Missing> {
  if (tracked) return missingOf(source, (name) => tracked.has(name))
  return { ...(await missingOf(source, (name) => !LOCAL.test(name))), more: true }
}

/**
 * Where Claude Code keeps what it remembers of a folder. It cuts a long path and adds a sign of its own, which isn't known here:
 * then null.
 */
function memoryOf(claude: string, source: string): string | null {
  const name = source.replace(/[^a-zA-Z0-9]/g, '-')
  return name.length > 200 ? null : path.join(claude, 'projects', name, 'memory')
}

export interface Places {
  /** The person's home folder. */
  home: string
  /** Where Claude Code keeps the person's settings. */
  claude: string
}
/** `copy`: where it is or would be. `missing`: what the project has and the copy doesn't. */
export async function leftOut(
  at: { source: string; copy: string; missing: readonly string[]; hooks: boolean },
  { home, claude }: Places,
): Promise<LeftOut[]> {
  const { source, copy, missing, hooks } = at
  const found: LeftOut[] = []
  for (let folder = path.dirname(source); ; folder = path.dirname(folder)) {
    // What lies above both is found from both.
    if (isInside(folder, copy)) break
    for (const [name, kind] of Object.entries(NAMES)) {
      if (folder === home && PERSONS.test(name)) continue
      const file = path.join(folder, name)
      if (await has(file)) found.push({ kind, where: 'above', path: file })
    }
  }
  const own = (kind: LeftOut['kind'], name: string) =>
    found.push({ kind, where: 'project', path: path.join(source, name) })
  for (const name of missing) own(kindOf(name), name)
  if (hooks) own('checks', '.git/hooks')
  if (await has(path.join(source, '.gitmodules'))) own('submodules', '.gitmodules')
  const memory = memoryOf(claude, source)
  if (memory !== null && (await has(memory)))
    found.push({ kind: 'memory', where: 'person', path: memory })
  return found
}
