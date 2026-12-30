import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  type Dirent,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isInside } from '../../../workspace/policy.ts'
import type { KeptInside } from '../../confine/args.ts'
import { askGit, namedBy, type readSettings } from './git-settings.ts'
import { COPIES, isHidden, isRules, isRunOutside, isWords, PACKAGES } from './names.ts'

// What a project holds that a command in the box may not change or read (decision 266), looked up before each command.

/** Not there, and nothing may put it there: this empty one of Score's stands in its place while a command runs. */
export interface Placeholder {
  path: string
  /** Null: a folder. */
  text: string | null
}
export interface Survey {
  kept: Map<string, KeptInside>
  placeholders: Placeholder[]
  /** Nothing may be here, and an empty one would show in the project, so it is taken away when it comes. */
  empty: string[]
  /** Links that stand for something that is kept. They can't be bound, so they are put back when they change. */
  links: Map<string, string>
  /** Folders of Git itself. */
  gits: string[]
  /** Every `.git`, and what programs go by, wherever it is: what comes later was made in the box. */
  known: Set<string>
}

/** A project this large would take too long to look through before every command. */
export const MOST_ENTRIES = 300_000
/** Git takes this for "the shared settings are here", as without the file. */
const HERE = '.\n'

export class SurveyError extends Error {}

type AskGit = (tree: string, git: string) => ReturnType<typeof readSettings>

const typeOf = (path: string): 'folder' | 'file' | 'link' | 'other' | null => {
  try {
    const stat = lstatSync(path)
    return stat.isDirectory()
      ? 'folder'
      : stat.isFile()
        ? 'file'
        : stat.isSymbolicLink()
          ? 'link'
          : 'other'
  } catch {
    return null
  }
}

export function survey(folder: string, ask: AskGit = askGit): Survey {
  const kept = new Map<string, KeptInside>()
  const found: Survey = {
    ...{ kept, placeholders: [], empty: [], links: new Map(), gits: [], known: new Set() },
  }
  let left = MOST_ENTRIES

  const keep = (path: string, how: KeptInside['how']): void => {
    const type = typeOf(path)
    if (type === null) return
    if (type !== 'link') {
      const before = kept.get(path)?.how
      if (before === undefined || how === 'hidden')
        kept.set(path, { path, how, folder: type === 'folder' })
      return
    }
    found.links.set(path, readlinkSync(path))
    let real: string
    try {
      real = realpathSync(path)
    } catch {
      return
    }
    if (real !== folder && isInside(folder, real)) keep(real, how)
  }
  const keepOrFill = (path: string, text: string | null) => {
    if (typeOf(path) === null) found.placeholders.push({ path, text })
    else keep(path, 'read-only')
  }

  function repository(tree: string): void {
    const git = join(tree, '.git')
    found.known.add(git)
    const type = typeOf(git)
    if (type === 'link')
      throw new SurveyError(`${git} is a link, so Score can’t keep Git’s settings safe there.`)
    // It only says where the folder of Git is. One outside the project isn't in the box.
    if (type !== 'folder') return keep(git, 'read-only')
    found.gits.push(git)
    keep(git, 'pin')
    keep(join(git, 'config'), 'read-only')
    keep(join(git, 'modules'), 'read-only')
    keepOrFill(join(git, 'hooks'), null)
    keepOrFill(join(git, 'info'), null)
    keepOrFill(join(git, 'config.worktree'), '')
    keepOrFill(join(git, 'commondir'), HERE)
    const copies = join(git, COPIES)
    if (typeOf(copies) === 'folder')
      for (const name of readdirSync(copies)) {
        const copy = join(copies, name)
        if (typeOf(copy) !== 'folder') continue
        keep(join(copy, 'commondir'), 'read-only')
        keep(join(copy, 'gitdir'), 'read-only')
        keepOrFill(join(copy, 'config.worktree'), '')
      }
    let settings: ReturnType<AskGit>
    try {
      settings = ask(tree, git)
    } catch (error) {
      throw new SurveyError((error as Error).message)
    }
    const named = namedBy(settings, { folder, tree, git })
    for (const path of named.kept) keep(path, 'read-only')
    found.empty.push(...named.empty)
  }

  /** `top`: the project itself or a copy of it. */
  function look(at: string, top: boolean): void {
    let entries: Dirent[]
    try {
      entries = readdirSync(at, { withFileTypes: true })
    } catch {
      // It may be opened again in the box, which runs as the same user.
      return void (at !== folder && keep(at, 'hidden'))
    }
    if ((left -= entries.length) < 0)
      throw new SurveyError('This project has too many files to look through before a command.')
    const names = new Set(entries.map(({ name }) => name))
    if (isBare(names)) found.known.add(join(at, 'HEAD'))
    if (top) {
      if (!names.has('.claude')) {
        found.placeholders.push({ path: join(at, '.claude'), text: null })
        found.known.add(join(at, '.claude'))
      }
      for (const name of ['.mcp.json', '.codex'])
        if (!names.has(name)) found.empty.push(join(at, name))
    }
    for (const entry of entries) {
      const { name } = entry
      const path = join(at, name)
      if (name === '.git') {
        repository(at)
        continue
      }
      if (isHidden(name)) {
        keep(path, 'hidden')
        continue
      }
      if (isRules(name)) found.known.add(path)
      if (isRules(name) || isWords(name) || isRunOutside(name)) keep(path, 'read-only')
      if (!entry.isDirectory() || name === PACKAGES) continue
      if (name === '.claude' && typeOf(join(path, COPIES)) === 'folder') {
        keep(join(path, COPIES), 'pin')
        for (const copy of readdirSync(join(path, COPIES), { withFileTypes: true }))
          if (copy.isDirectory()) look(join(path, COPIES, copy.name), true)
      } else look(path, false)
    }
  }
  look(folder, true)
  return found
}

/** Git takes a folder with these for a repository, also without a `.git`, as soon as it is started in it. */
export const isBare = (names: ReadonlySet<string>): boolean =>
  names.has('HEAD') && (names.has('commondir') || (names.has('objects') && names.has('refs')))

type State = 'open' | 'shut' | 'hidden'
const STATE = { pin: 'open', 'read-only': 'shut', hidden: 'hidden' } as const

/**
 * For the box, each folder before what is in it. A folder that leads to something kept is pinned: Linux lets a folder be renamed
 * with a mount in it, and then another one could take its name.
 */
export function boundInside(folder: string, all: Iterable<KeptInside>): KeptInside[] {
  const list = new Map<string, KeptInside>()
  const stateAbove = (path: string): State => {
    for (let at = dirname(path); at !== folder && isInside(folder, at); at = dirname(at)) {
      const one = list.get(at)
      if (one) return STATE[one.how]
    }
    return 'open'
  }
  const parts = (path: string) => path.split('/').length
  for (const one of [...all].sort((a, b) => parts(a.path) - parts(b.path))) {
    const above: string[] = []
    for (let at = dirname(one.path); at !== folder && isInside(folder, at); at = dirname(at))
      above.unshift(at)
    for (const path of above)
      if (!list.has(path) && stateAbove(path) === 'open')
        list.set(path, { path, how: 'pin', folder: true })
    const state = stateAbove(one.path)
    if (state === 'hidden' || (state === 'shut' && one.how === 'read-only')) continue
    // Pinned as the way to something else before.
    if (!list.has(one.path) || one.how !== 'pin') list.set(one.path, one)
  }
  return [...list.values()].sort((a, b) => parts(a.path) - parts(b.path))
}

/** Settings of a repository that start nothing and lead nowhere. */
const HARMLESS =
  /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol)|user\.(?:name|email)|extensions\.(?:objectformat|refstorage)|init\.defaultbranch|branch\..*\.(?:remote|merge|rebase)|remote\..*\.(?:url|fetch))$/

/**
 * Whether a `.git` that was made in the box may stay. Git outside looks into a repository inside another one as soon as that one's
 * index names it, and runs what its settings say. `of`: the known folders of Git.
 */
export function isHarmlessGit(path: string, of: readonly string[], ask: AskGit = askGit): boolean {
  try {
    const type = typeOf(path)
    if (type === 'file') {
      const to = /^gitdir: (.+)\n?$/.exec(readFileSync(path, 'utf8'))?.[1]
      if (to === undefined) return false
      const place = resolve(dirname(path), to)
      // A copy that `git worktree add` made, with the settings of its project.
      return (
        of.some((git) => dirname(place) === join(git, COPIES)) &&
        typeOf(place) === 'folder' &&
        typeOf(join(place, 'config.worktree')) === null &&
        readFileSync(join(place, 'commondir'), 'utf8').trim() === '../..'
      )
    }
    if (type !== 'folder') return false
    if (
      ['commondir', 'config.worktree', 'modules'].some((name) => typeOf(join(path, name)) !== null)
    )
      return false
    if (typeOf(join(path, 'config')) !== 'file') return false
    const hooks = typeOf(join(path, 'hooks'))
    if (hooks !== null && hooks !== 'folder') return false
    if (hooks && readdirSync(join(path, 'hooks')).some((name) => !name.endsWith('.sample')))
      return false
    const own = `file:${join(path, 'config')}`
    return ask(dirname(path), path)
      .filter(
        ({ origin }) =>
          origin === own || resolve(dirname(path), origin.slice(5)) === join(path, 'config'),
      )
      .every(({ key }) => HARMLESS.test(key))
  } catch {
    return false
  }
}
