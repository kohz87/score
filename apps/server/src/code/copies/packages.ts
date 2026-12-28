import { createHash } from 'node:crypto'
import { constants as C } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, open, readdir, readlink, rename, symlink, writeFile } from 'node:fs/promises' // prettier-ignore
import path from 'node:path'
import type { Disk } from '../../runtimes/score/sandbox/disk-guard.ts'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import { ignoreAlso } from './bring-along.ts'
import { removeTree } from './copy-place.ts'
import { linkInCopy } from './package-links.ts'
import { together } from './together.ts'

// The installed packages of a project go into a goal's copy, once (decision 253). Every file is one of its own there, never a link
// or a second name of the person's: an agent that changes its packages changes nothing of theirs. They are gathered inside the
// copy's `.git` and moved to their place only when all are there, so half of them is never seen. No link is followed.

const GB = 1024 ** 3
export const PACKAGES_MAX_BYTES = 4 * GB
export const PACKAGES_LEAVE_BYTES = 10 * GB
const NAME = 'node_modules'
/** Its tools' own store of what they made; it knows the person's paths, and they make it again. */
const CACHE = '.cache'
const STAGE = 'score-packages'
/** What says which packages belong here. Without one of these beside it, a folder of that name is something else. */
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'] // prettier-ignore
const TELLS = ['package.json', 'pnpm-workspace.yaml', ...LOCKS]
const LOCK_MAX_BYTES = 64 * 1024 ** 2
const [DEEP, LOOKED_MAX, FOLDERS_MAX] = [4, 4000, 60]
/** They can have the person's sign-in for a store of packages, and no program needs them to run. */
const SIGN_IN = /^(?:\.npmrc|\.yarnrc.*|\.netrc|\.env.*)$/i
const comes = ({ name }: { name: string }) => !SIGN_IN.test(name)
/** A program's small starter can have the project's whole path in it. */
const STARTER_MAX_BYTES = 64 * 1024

export interface PackagesWay {
  signal: AbortSignal
  progress(this: void, done: number, total: number): void
}
interface Places {
  source: string
  copy: string
}
/** `why`: they aren't there, in a sentence; null: they are, or the project has none to have. */
export type PackagesEnd = { copied: number; links: number } | { why: string | null }

export const sizeWords = (bytes: number): string =>
  bytes >= GB / 10
    ? `${(bytes / GB).toFixed(1)} GB`
    : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`

const O_FOLDER = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW
/** Held open, so that nothing on the way to it can be changed for something else. */
async function inFolder<T>(folder: string, work: (base: string) => Promise<T>): Promise<T> {
  const held = await open(folder, O_FOLDER)
  try {
    return await work(`/proc/self/fd/${held.fd}`)
  } finally {
    await held.close()
  }
}

/** The folders of a project that can have packages, itself first as '': real ones alone, not deep, and nothing hidden. */
async function foldersIn(root: string): Promise<{ folder: string; has: boolean }[]> {
  const found: { folder: string; has: boolean }[] = []
  const left: [folder: string, deep: number][] = [['', 0]]
  while (left.length > 0 && found.length < LOOKED_MAX) {
    const [folder, deep] = left.shift()!
    const entries = await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => [])
    const inside = entries.filter((one) => one.isDirectory()).map(({ name }) => name)
    found.push({ folder, has: inside.includes(NAME) })
    if (deep < DEEP)
      for (const name of inside.sort())
        if (name !== NAME && !name.startsWith('.')) left.push([path.join(folder, name), deep + 1])
  }
  return found
}

/** Of a file's bytes; '' when it isn't there. Anything but a plain file of a sane size throws. */
async function digestOf(root: string, folder: string, name: string): Promise<string> {
  const parts = folder === '' ? [] : folder.split('/')
  const held = await new WorkspaceAccess(root, []).strictParent(parts).catch(() => null)
  if (held === null) return ''
  try {
    const file = await open(`${held.base}/${name}`, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK).catch(
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      },
    )
    if (file === null) return ''
    try {
      const { size } = await file.stat()
      if (size > LOCK_MAX_BYTES) throw new Error(`${name} is too large.`)
      const sum = createHash('sha256')
      const part = Buffer.alloc(1024 * 1024)
      for (let at = 0; at <= LOCK_MAX_BYTES;) {
        const { bytesRead } = await file.read(part, 0, part.length, at)
        if (bytesRead === 0) break
        sum.update(part.subarray(0, bytesRead))
        at += bytesRead
      }
      return sum.digest('hex')
    } finally {
      await file.close()
    }
  } finally {
    await held.close()
  }
}
const tellsOf = (root: string, folder: string, names = TELLS): Promise<string[]> =>
  Promise.all(names.map((name) => digestOf(root, folder, name)))

/** One text for all lock files of a folder: another text means other packages. */
export async function lockState(root: string): Promise<string> {
  const sum = createHash('sha256')
  for (const { folder } of await foldersIn(root)) {
    const locks = await tellsOf(root, folder, LOCKS).catch(() => ['?'])
    if (locks.some(Boolean)) sum.update(JSON.stringify([folder, locks]))
  }
  return sum.digest('hex')
}

const folderNames = (folder: string): string[] => (folder === '' ? [] : folder.split('/'))
/** Whether the copy says the same about packages in this folder and in all above it, up to the project itself. */
async function isSame({ source, copy }: Places, folder: string): Promise<boolean> {
  const names = folderNames(folder)
  for (let n = 0; n <= names.length; n += 1) {
    const at = names.slice(0, n).join('/')
    const both = await Promise.all([tellsOf(source, at), tellsOf(copy, at)]).catch(() => null)
    if (both === null || both[0].join() !== both[1].join()) return false
    if (n === names.length && !both[0].some(Boolean)) return false
  }
  return true
}

/** As many bytes as they need at most when every file is one of its own. */
async function sizeOf(folder: string, signal: AbortSignal): Promise<number> {
  return inFolder(folder, async (base) => {
    let bytes = 0
    const entries = await readdir(base, { withFileTypes: true })
    const files = entries.filter((one) => one.isFile() && comes(one))
    signal.throwIfAborted()
    const add = async ({ name }: { name: string }) => {
      const { size, blocks } = await lstat(`${base}/${name}`)
      bytes += Math.max(size, blocks * 512)
    }
    await together(files, add, () => signal.throwIfAborted())
    for (const one of entries)
      if (one.isDirectory() && one.name !== CACHE)
        bytes += await sizeOf(`${base}/${one.name}`, signal)
    return bytes
  })
}

interface Work extends Places, PackagesWay {
  total: number
  done: number
  links: number
}
/** `at`: the folder's name in the project. */
async function copyFolder(from: string, to: string, at: string, work: Work): Promise<void> {
  await mkdir(to, { mode: 0o700 })
  await inFolder(from, (source) =>
    inFolder(to, async (target) => {
      const entries = await readdir(source, { withFileTypes: true })
      const single = entries.filter((one) => (one.isFile() || one.isSymbolicLink()) && comes(one))
      const bring = async (one: (typeof single)[number]) => {
        const [old, fresh] = [`${source}/${one.name}`, `${target}/${one.name}`]
        if (one.isFile()) return copyOne(old, fresh, path.basename(at) === '.bin', work)
        const link = linkInCopy(await readlink(old), at, work.source)
        if (link === null) work.links += 1
        else await symlink(link, fresh)
      }
      work.signal.throwIfAborted()
      await together(single, bring, () => {
        // The folder can grow while it is copied.
        if (work.done > PACKAGES_MAX_BYTES) throw new Error('The packages grew past the limit.')
        work.progress(Math.min(work.done, work.total), work.total)
        work.signal.throwIfAborted()
      })
      for (const one of entries)
        if (one.isDirectory() && one.name !== CACHE)
          await copyFolder(`${source}/${one.name}`, `${target}/${one.name}`, `${at}/${one.name}`, work) // prettier-ignore
      await chmod(target, ((await lstat(`${source}/.`)).mode & 0o777) | 0o700)
    }),
  )
}
async function copyOne(from: string, to: string, isStarter: boolean, work: Work): Promise<void> {
  const file = await open(from, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
  try {
    const st = await file.stat()
    if (!st.isFile()) return
    const bytes = Math.max(st.size, st.blocks * 512)
    if (isStarter && st.size <= STARTER_MAX_BYTES) {
      const text = (await file.readFile()).toString('latin1')
      const own = (root: string) => Buffer.from(`${root}/`).toString('latin1')
      if (text.includes(own(work.source))) {
        const here = text.replaceAll(own(work.source), () => own(work.copy))
        await writeFile(to, Buffer.from(here, 'latin1'), { flag: 'wx', mode: st.mode & 0o777 })
        work.done += bytes
        return
      }
    }
    // The blocks are shared until one side writes, where the disk can do that; it is another file either way.
    await copyFile(`/proc/self/fd/${file.fd}`, to, C.COPYFILE_EXCL | C.COPYFILE_FICLONE)
    work.done += bytes
  } finally {
    await file.close()
  }
}

/** Whether packages are there, or something else of that name: a link isn't followed. */
async function isTaken(copy: string, folder: string): Promise<boolean> {
  const at = path.join(copy, folder, NAME)
  const st = await lstat(at).catch(() => null)
  return st !== null && (!st.isDirectory() || (await readdir(at)).length > 0)
}
const isThere = (copy: string, folder: string): Promise<boolean> =>
  new WorkspaceAccess(copy, []).strictParent(folderNames(folder)).then(
    (held) => held.close().then(() => true),
    () => false,
  )

/** The card waits no longer for their size. */
const LOOK_MS = 3000
const IF_SAME = 'Score copies them once, if the copy has the same lock file.'
const NONE = 'The project’s own folder has no installed packages.'
const OTHER = 'The package or lock file in the project’s folder isn’t the one that the copy has.'

/** For the person before Start; null: nothing of the kind would happen. `copy`: the one this chat goes on in. */
export async function packagesBefore(source: string, copy: string | null): Promise<string | null> {
  const folders = (await foldersIn(source)).filter(({ has }) => has)
  const left: string[] = []
  for (const { folder } of folders)
    if (copy === null || !(await isTaken(copy, folder))) left.push(path.join(source, folder, NAME))
  if (left.length === 0) return null
  let bytes = 0
  try {
    const signal = AbortSignal.timeout(LOOK_MS)
    for (const folder of left) bytes += await sizeOf(folder, signal)
  } catch {
    return `Installed packages: ${IF_SAME}`
  }
  return bytes > PACKAGES_MAX_BYTES
    ? `Installed packages: ${sizeWords(bytes)}. Score copies at most ${sizeWords(PACKAGES_MAX_BYTES)}, so the goal starts without them.`
    : `Installed packages: ${sizeWords(bytes)}. ${IF_SAME}`
}

/** Rejects when `signal` ends it; nothing of it stays then. */
export async function bringPackages(
  places: Places,
  deps: { ignored(this: void, names: string[]): Promise<ReadonlySet<string>>; disk: Disk },
  way: PackagesWay,
): Promise<PackagesEnd> {
  const { source, copy } = places
  const { signal } = way
  const git = await new WorkspaceAccess(copy, []).strictParent(['.git'])
  const { dev } = await lstat(`${git.base}/.`)
  const clear = () => removeTree(git.base, Buffer.from(STAGE), dev)
  try {
    // Of a server that was ended in the middle.
    await clear()
    const folders = await foldersIn(source)
    const there = folders.filter(({ has }) => has).map(({ folder }) => folder)
    const asked = there.slice(0, FOLDERS_MAX).map((folder) => path.join(folder, NAME))
    const ignored = asked.length > 0 ? await deps.ignored(asked) : new Set<string>()
    const wanted: string[] = []
    let [had, other] = [false, false]
    for (const folder of there.slice(0, FOLDERS_MAX)) {
      signal.throwIfAborted()
      if (!ignored.has(path.join(folder, NAME)) || !(await isThere(copy, folder))) continue
      if (await isTaken(copy, folder)) had = true
      else if (await isSame(places, folder)) wanted.push(folder)
      else other = true
    }
    if (wanted.length === 0) {
      if (had) return { why: null }
      if (other) return { why: OTHER }
      return {
        why: (await digestOf(copy, '', 'package.json').catch(() => '?')) === '' ? null : NONE,
      }
    }
    let total = 0
    for (const folder of wanted) total += await sizeOf(path.join(source, folder, NAME), signal)
    if (total > PACKAGES_MAX_BYTES)
      return { why: `They take ${sizeWords(total)}, and Score copies at most ${sizeWords(PACKAGES_MAX_BYTES)}.` } // prettier-ignore
    if ((await deps.disk.free(copy)) - total < PACKAGES_LEAVE_BYTES)
      return { why: `With their ${sizeWords(total)} less than ${sizeWords(PACKAGES_LEAVE_BYTES)} would be left on the disk.` } // prettier-ignore
    const work: Work = { ...places, ...way, total, done: 0, links: 0 }
    way.progress(0, total)
    await mkdir(`${git.base}/${STAGE}`, { mode: 0o700 })
    for (const [n, folder] of wanted.entries())
      await copyFolder(path.join(source, folder, NAME), `${git.base}/${STAGE}/${n}`, path.join(folder, NAME), work) // prettier-ignore
    signal.throwIfAborted()
    // Git ignores them in the project, perhaps by a rule that only that folder has.
    const at = new WorkspaceAccess(copy, [])
    await ignoreAlso(at, wanted.map((folder) => path.join(folder, NAME))) // prettier-ignore
    for (const [n, folder] of wanted.entries()) {
      const parent = await at.strictParent(folderNames(folder))
      const move = rename(`${git.base}/${STAGE}/${n}`, `${parent.base}/${NAME}`)
      await move.finally(() => parent.close())
    }
    return { copied: work.done, links: work.links }
  } finally {
    await clear().finally(() => git.close())
  }
}
