import { createHash } from 'node:crypto'
import { lstat, readdir, readlink } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from '../../errors.ts'
import {
  IGNORE_MAX_BYTES,
  ignoreRules,
  isIgnored,
  type IgnoreChain,
} from '../../workspace/ignore-rules.ts'
import type { GitChoices } from '../../domain/goals/work/place.ts'
import { WorkspaceError } from '../../workspace/policy.ts'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import { canWrite } from '../folders.ts'
import { readBytes } from '../../workspace/workspace-fs.ts'
import type { PersonsLists } from './global-list.ts'
import {
  addToList,
  canSave,
  isExample,
  isNeverSaved,
  whyByName,
  type Out,
  type Why,
} from './leave-out.ts'
import { findSecrets, type Secret } from './passwords.ts'

// Everything in a folder that has no first version yet: what would be saved, with a sum of the very bytes that were searched for
// keys, and what stays out (decision 258). It reads only, follows no link, and ends at a limit instead of holding Score up.

/** They can't change what no press may change (`canSave`). */
export const NO_CHOICES: GitChoices = { save: new Set(), leave: new Set() }
export interface LookAs {
  limits?: LookLimits
  choices?: GitChoices
  /** Gets the very bytes of each file that is saved, in its turn. */
  keep?(this: void, name: string, data: Buffer): Promise<void>
}

export interface LookLimits {
  /** Names looked at. */
  names: number
  /** Files that would be saved. */
  files: number
  bytes: number
  /** Signs in all the paths together, for each of them is shown. */
  signs: number
  /** Folders inside each other. */
  depth: number
  ms: number
}
export const FIRST_LIMITS: LookLimits = {
  ...{ names: 100_000, files: 20_000, bytes: 400 * 1024 * 1024, signs: 4_000_000 },
  ...{ depth: 60, ms: 20_000 },
}
export type FileMode = '100644' | '100755' | '120000'
export interface FolderLook {
  /** By their paths. The ignore list isn't among them when Score has to write it. */
  files: [path: string, mode: FileMode, sum: string][]
  /** What only looks like one: saved, unless the person said no. */
  maybe: { path: string; why: Secret; isOut: boolean; isLoose: boolean }[]
  /** `isSaved`: by the person's word all the same. */
  out: (Pick<Out, 'path' | 'isFolder' | 'why'> & { isLoose: boolean; isSaved: boolean })[]
  /** What has to stand at the end of the ignore list, and the sum of what is there; null: it can stay. */
  ignore: { add: string; before: string | null } | null
}

export const LIST = '.gitignore'
/** A larger file is never saved: it isn't read. */
const SAVE_ONE_MAX_BYTES = 50 * 1024 * 1024
const refuse = (message: string) => new HttpError(409, 'conflict', message)
const tooMuch = (what: string) =>
  refuse(
    `There is too much in this folder: ${what}. Set up Git in your own terminal, with a list of what should stay out in “.gitignore”.`,
  )
const sumOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const sizeOf = (bytes: Buffer | null) => bytes?.length ?? 0
const codeOf = (error: unknown) => (error as { code?: string }).code
const OF_FILE = new Set([
  'ENOENT',
  'ENOTDIR',
  'EACCES',
  'EPERM',
  'EIO',
  'ELOOP',
  'EINVAL',
  'ENXIO',
  'ESTALE',
])
/** It lies in the file. Any other failure, such as too many open files, is Score's own and says nothing about a file. */
function assertOfFile(error: unknown): void {
  if (!(error instanceof WorkspaceError || OF_FILE.has(codeOf(error) ?? ''))) throw error
}
const isGone = (error: unknown) => ['ENOENT', 'not_found'].includes(codeOf(error) ?? '')
const many = (n: number) => String(n).replace(/\B(?=(?:\d{3})+$)/g, ',')

/** Whether these are the names inside a repository without files of its own. */
export const isBare = (names: ReadonlySet<string>): boolean =>
  ['HEAD', 'objects', 'refs'].every((name) => names.has(name))

/** By its words alone: whether it leads anywhere isn't asked. */
const leadsOut = (folder: string, target: string): boolean => {
  const to = path.posix.normalize(path.posix.join(folder, target))
  return path.isAbsolute(target) || to === '..' || to.startsWith('../')
}

/** To be waited for in every long work: others get their turn after so many ms. */
function pauses(ms: number, isLate: () => void): () => Promise<void> | void {
  let last = performance.now()
  return () => {
    isLate()
    if (performance.now() - last < ms) return undefined
    return new Promise((resolve) => {
      setImmediate(() => {
        last = performance.now()
        resolve()
      })
    })
  }
}

export async function lookAtFolder(
  root: string,
  lists: PersonsLists,
  { limits = FIRST_LIMITS, choices = NO_CHOICES, keep }: LookAs = {},
): Promise<FolderLook> {
  const access = new WorkspaceAccess(root, [])
  const until = performance.now() + limits.ms
  const files: FolderLook['files'] = []
  const out: Out[] = []
  const maybe: Omit<FolderLook['maybe'][number], 'isLoose'>[] = []
  /** Saved by the person's word, and why it would have stayed out. */
  const passed: Pick<Out, 'path' | 'isFolder' | 'why'>[] = []
  let mine: Buffer | null = null
  let [names, bytes, signs] = [0, 0, 0]
  const pause = pauses(20, () => {
    if (performance.now() <= until) return
    if (keep)
      throw refuse(
        'Saving took too long, so nothing was changed. Try again when this computer has less to do, or set up Git in your own terminal.',
      )
    throw tooMuch(`Score couldn’t look at all of it in ${Math.round(limits.ms / 1000)} seconds`)
  })

  const save = async (name: string, mode: FileMode, data: Buffer) => {
    if (files.length === limits.files) throw tooMuch(`more than ${many(limits.files)} files`)
    bytes += data.length
    signs += name.length
    if (signs > limits.signs) throw tooMuch('names that are too long to show')
    if (bytes > limits.bytes) throw tooMuch(`more than ${limits.bytes / 1024 / 1024} MB`)
    await keep?.(name, data)
    files.push([name, mode, sumOf(data)])
  }
  /** One file or link. Why it stays out; null: it is saved, or gone. `unless`: null where the person wants it all the same. */
  async function whyNot(
    at: string,
    name: string,
    isLink: boolean,
    unless: (why: Why) => Why | null,
  ): Promise<Why | null> {
    let its: [mode: FileMode, data: Buffer]
    try {
      if (isLink) {
        const target = await readlink(at, { encoding: 'buffer' })
        const isOut = leadsOut(path.posix.dirname(name), target.toString('utf8'))
        if (isOut && unless('link') !== null) return 'link'
        its = ['120000', target]
      } else {
        const { size, mode } = await lstat(at)
        if (size > SAVE_ONE_MAX_BYTES) return 'large'
        its = [mode & 0o100 ? '100755' : '100644', await readBytes(at, SAVE_ONE_MAX_BYTES)]
      }
    } catch (error) {
      assertOfFile(error)
      // Gone since its folder was read.
      if (isGone(error)) return null
      return codeOf(error) === 'payload_too_large' ? 'large' : 'unread'
    }
    // From here on nothing that fails lies in the file.
    if (!isLink) {
      const found = await findSecrets(name, its[1], pause)
      if (found.sure !== null && (found.sure === 'shape' || unless('key') !== null))
        return found.sure
      const doubt = found.maybe ?? (isExample(path.posix.basename(name)) ? 'password' : null)
      if (doubt !== null && !choices.save.has(name)) {
        const isOut = choices.leave.has(name)
        maybe.push({ path: name, why: doubt, isOut })
        if (isOut) return doubt
      }
    }
    await save(name, ...its)
    return null
  }
  /** Whether a real key is in a file that stays out by its name, so that nobody is offered to save it. */
  async function holdsKey(at: string, name: string): Promise<boolean> {
    const data = await readBytes(at, SAVE_ONE_MAX_BYTES).catch(assertOfFile)
    return data !== undefined && (await findSecrets(name, data, pause)).sure === 'shape'
  }
  /** The rules of a folder's own list. */
  async function rulesAt(base: string, segments: string[]) {
    const found = await readBytes(`${base}/${LIST}`, IGNORE_MAX_BYTES).catch(assertOfFile)
    if (found === undefined)
      throw refuse(
        `Score can’t use “${[...segments, LIST].join('/')}”: it isn’t a plain file, is too large, or can’t be read. Put a plain file there first.`,
      )
    if (segments.length === 0) mine = found
    return ignoreRules(found)
  }

  async function walk(segments: string[], above: IgnoreChain): Promise<void> {
    const folder = segments.join('/')
    const within = (name: string) => (folder === '' ? name : `${folder}/${name}`)
    const leave = (at: string[], isFolder: boolean, why: Why, isKept = false) =>
      out.push({
        ...{ path: at.join('/'), isFolder, why, isKept },
        below: chain.filter(({ above: n }) => n > 0),
      })
    let chain = above
    const whole = (why: Why) => void leave(segments, true, why)
    if (segments.length === limits.depth)
      throw tooMuch(`more than ${limits.depth} folders inside each other`)
    const dir = await access.acquireDir(path.join(root, ...segments)).catch((error: unknown) => {
      if (segments.length === 0) throw error
      assertOfFile(error)
      return isGone(error) ? 'gone' : 'unread'
    })
    if (dir === 'gone') return
    if (dir === 'unread') return whole(dir)
    const folders: string[] = []
    try {
      const entries = await readdir(dir.base, { withFileTypes: true })
      names += entries.length
      if (names > limits.names) throw tooMuch(`more than ${many(limits.names)} names`)
      const here = new Set(entries.map(({ name }) => name))
      if (segments.length > 0) {
        if (here.has('.git') || isBare(here)) return whole('repository')
        if (here.has('pyvenv.cfg')) return whole('packages')
      }
      if (here.has(LIST))
        chain = [...above, { above: segments.length, rules: await rulesAt(dir.base, segments) }]
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        await pause()
        const { name } = entry
        const at = `${dir.base}/${name}`
        if (name === '.git') continue
        // A name that isn't UTF-8 can't be asked for.
        if (name.includes('\u{fffd}') && !(await lstat(at).catch(() => null)))
          throw refuse(
            `Score can’t read the name of a file${folder === '' ? '' : ` in “${folder}”`}. Rename it first.`,
          )
        const [isFolder, isLink] = [entry.isDirectory(), entry.isSymbolicLink()]
        if (!isFolder && !entry.isFile() && !isLink) continue
        const its = [...segments, name]
        const isMine = isIgnored(chain, its, isFolder)
        let gone: Why | null = null
        const unless = (why: Why): Why | null => {
          if (!choices.save.has(within(name)) || !canSave(why, name)) return why
          gone ??= why
          return null
        }
        const byName =
          (isNeverSaved(name, isLink) ? 'name' : null) ??
          whyByName(name, isFolder, here) ??
          (isMine || isIgnored([...lists.global, ...chain], its, isFolder) ? 'ignored' : null)
        let why = byName && unless(byName)
        const mayAsk = why === 'key' || why === 'password'
        if (mayAsk && entry.isFile() && (await holdsKey(at, within(name)))) why = 'shape'
        why ??= isFolder ? null : await whyNot(at, within(name), isLink, unless)
        if (why === null && gone !== null) passed.push({ path: within(name), isFolder, why: gone })
        if (why !== null) leave(its, isFolder, why, isMine)
        else if (isFolder) folders.push(name)
      }
    } finally {
      await dir.close()
    }
    for (const name of folders) await walk([...segments, name], chain)
  }
  await walk([], lists.exclude)

  const isList = ([name]: FolderLook['files'][number]) => name === LIST
  // It can't be both what stays out and what says so.
  if (mine && !files.some(isList))
    throw refuse('Your “.gitignore” may hold a key, or stands on its own list. Look into it first.')
  const { add, loose } = await addToList(mine, out, lists.exclude, pause)
  const isLoose = (name: string) => loose.has(name)
  const left = new Set(maybe.flatMap((one) => (one.isOut ? [one.path] : [])))
  const its = {
    maybe: maybe.map((one) => ({ ...one, isLoose: isLoose(one.path) })),
    out: [
      ...out.filter((one) => !left.has(one.path)).map((one) => ({ ...one, isSaved: false })),
      ...passed.map((one) => ({ ...one, isSaved: true })),
    ].map(({ path: name, isFolder, why, isSaved }) => ({ path: name, isFolder, why, isSaved, isLoose: isLoose(name) })), // prettier-ignore
  }
  if (add === null) return { files, ...its, ignore: null }
  if (Buffer.byteLength(add) + sizeOf(mine) > IGNORE_MAX_BYTES)
    throw tooMuch('more has to stay out than fits into a “.gitignore”')
  if (mine !== null && !(await canWrite(path.join(root, LIST))))
    throw refuse('Score isn’t allowed to write in your “.gitignore”, and has to add to it. Allow that first.') // prettier-ignore
  const before = mine === null ? null : sumOf(mine)
  return { files: files.filter((file) => !isList(file)), ...its, ignore: { add, before } }
}
