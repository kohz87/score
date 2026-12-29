import { constants as C } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from '../../errors.ts'
import { SWITCHING } from '../git/box-copy.ts'
import { makeAgentWorkspace } from '../../workspace/base.ts'
import type { RootPolicy } from '../../workspace/policy.ts'
import { WorkspaceAccess, type DirHandle } from '../../workspace/workspace-access.ts'
import { together } from './together.ts'

// Score's own place for copies of projects (decision 239): `<folder of the agents' workspaces>/_copies/<id>`. No agent's id begins
// with `_`. One that brings instructions from above its project has folders of its own above it (decision 242):
// `_copies/<id>.above/up/…/<id>`. Agents write in these folders, so what is made or removed here is reached from a folder that is held open, and no
// link is followed.

export const COPIES = '_copies'
/** First versions of folders without Git, while they are made (`git-setup/own-work.ts`). */
export const FIRST = '_first'
export const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** Only a handle, also on a folder without any rights. Node has no name for it. */
const O_PATH = 0o10000000
const FOLDER = O_PATH | C.O_DIRECTORY | C.O_NOFOLLOW
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

const heldOpen = (folder: string): Promise<DirHandle> =>
  new WorkspaceAccess(folder, []).acquireDir(folder)

/** A place of Score's own, made when it isn't there. The rules for folders hold for it as for every other, and no agent works in it. */
export async function ownPlace(base: string, name: string, policy: RootPolicy): Promise<string> {
  const place = await makeAgentWorkspace(base, name, policy, { mode: 0o700 })
  if (place !== path.join(await realpath(base), name))
    throw new HttpError(
      ...([409, 'conflict'] as const),
      `Score’s folder for copies, ${path.join(base, name)}, is a link to another place, so Score doesn’t use it.`,
    )
  return place
}

const UP = 'up'
const topOf = (id: string) => `${id}.above`
/** `levels`: so many folders above it are only its own. */
export const copyRoot = (place: string, id: string, levels: number): string =>
  path.join(place, ...(levels > 0 ? [topOf(id), ...Array<string>(levels - 1).fill(UP)] : []), id)
/** Score's place that a copy lies in, and the names from there to it. */
function wayTo(root: string): { place: string; way: string[] } {
  const id = path.basename(root)
  const way = [id]
  let folder = path.dirname(root)
  for (; path.basename(folder) === UP; folder = path.dirname(folder)) way.unshift(UP)
  if (path.basename(folder) !== topOf(id)) return { place: path.dirname(root), way: [id] }
  return { place: path.dirname(folder), way: [topOf(id), ...way] }
}
export const levelsAbove = (root: string): number => wayTo(root).way.length - 1

/** An empty folder that wasn't there. */
export async function makeCopyFolder(root: string): Promise<void> {
  const { place, way } = wayTo(root)
  for (const [n, name] of way.entries()) {
    const held = await new WorkspaceAccess(place, []).strictParent(way.slice(0, n))
    await mkdir(`${held.base}/${name}`, { mode: 0o700 }).finally(() => held.close())
  }
}

/** The same for a copy that goes; throws when it isn't one of Score's. */
export function partsOf(root: string, id: string): { place: string; way: string[] } {
  const parts = wayTo(root)
  if (!ID.test(id) || path.basename(root) !== id || path.basename(parts.place) !== COPIES)
    throw new Error('This isn’t a copy of Score’s.')
  return parts
}

/** Removes all that lies in the folders above a copy but the way to it. */
export async function emptyAbove(root: string): Promise<void> {
  const { place, way } = wayTo(root)
  for (let n = 1; n < way.length; n += 1) {
    const held = await new WorkspaceAccess(place, []).strictParent(way.slice(0, n))
    try {
      const { dev } = await lstat(`${held.base}/.`)
      for (const name of await readdir(held.base, { encoding: 'buffer' }))
        if (!name.equals(Buffer.from(way[n]!))) await removeTree(held.base, name, dev)
    } finally {
      await held.close()
    }
  }
}

/** Every file in the folders above a copy, links too, and each folder that can't be read. */
export async function filesAbove(root: string): Promise<string[]> {
  const { place, way } = wayTo(root)
  if (way.length === 1) return []
  const access = new WorkspaceAccess(place, [])
  const [found, open]: [string[], string[]] = [[], [path.join(place, way[0]!)]]
  while (open.length > 0) {
    const folder = open.pop()!
    const held = await access.acquireDir(folder).catch(() => null)
    if (held === null) found.push(folder)
    else
      try {
        for (const entry of await readdir(held.base, { withFileTypes: true })) {
          const file = path.join(folder, entry.name)
          if (file !== root) (entry.isDirectory() ? open : found).push(file)
        }
      } finally {
        await held.close()
      }
  }
  return found.sort()
}

/** Whether something lies there; a link counts. */
export const isThere = (root: string | Buffer): Promise<boolean> =>
  lstat(root).then(
    () => true,
    (error: unknown) => {
      if (codeOf(error) === 'ENOENT') return false
      throw error
    },
  )

/** The branch a copy is on, from one small file. Null: on none, or it can't be told. */
export async function branchIn(root: string): Promise<string | null> {
  try {
    const git = await heldOpen(path.join(root, '.git'))
    try {
      const file = await open(`${git.base}/HEAD`, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
      try {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(2048), 0, 2048, 0)
        return /^ref: refs\/heads\/(.+)\n$/.exec(buffer.toString('utf8', 0, bytesRead))?.[1] ?? null
      } finally {
        await file.close()
      }
    } finally {
      await git.close()
    }
  } catch {
    return null
  }
}

/** Whether Score's place itself is there: a disk or a folder above it can be away for a while. */
export const placeIsThere = (root: string): Promise<boolean> => isThere(wayTo(root).place)

/** Whether a new branch was being taken when Git was stopped: the box's note says so (`box-copy.ts`). */
export async function isHalfSwitched(root: string): Promise<boolean> {
  if (!(await isThere(path.join(root, '.git')))) return false
  const git = await heldOpen(path.join(root, '.git'))
  return isThere(`${git.base}/${SWITCHING}`).finally(() => git.close())
}

/** Asked of everything but folders right before it goes, with its way from the folder at the top, as latin1. False: it has to stay. */
export type MayGo = (at: Buffer, way: string) => Promise<boolean>

/** Removes a copy with all that is in it and in its own folders above. Of a link only the link goes, and another disk is left alone. */
export async function removeCopy(root: string, id: string, mayGo?: MayGo): Promise<void> {
  const { place, way } = partsOf(root, id)
  // Away, and so perhaps the copy isn't gone.
  if (!(await isThere(place))) throw new Error('Score’s folder for copies isn’t there.')
  const held = await heldOpen(place)
  try {
    await removeTree(held.base, Buffer.from(way[0]!), (await lstat(`${held.base}/.`)).dev, mayGo)
  } finally {
    await held.close()
  }
}

/** Names are bytes: not every one is UTF-8. `disk`: the only one that anything is removed from. */
export async function removeTree(
  parent: string,
  name: Buffer,
  disk: number,
  mayGo?: MayGo,
  way = '',
): Promise<void> {
  const own = Buffer.concat([Buffer.from(`${parent}/`), name])
  const gone = (error: unknown) => {
    if (codeOf(error) !== 'ENOENT') throw error
  }
  const drop = async (file: Buffer, at: string) => {
    if (mayGo && !(await mayGo(file, at)) && (await isThere(file)))
      throw new Error('A file in this copy isn’t as it was kept, so it stays.')
    await unlink(file).catch(gone)
  }
  const wayOf = (one: Buffer) => `${way === '' ? '' : `${way}/`}${one.toString('latin1')}`
  let folder
  try {
    folder = await open(own, FOLDER)
  } catch (error) {
    if (['ENOTDIR', 'ELOOP'].includes(codeOf(error) ?? '')) return drop(own, way)
    return gone(error)
  }
  try {
    const { dev, mode } = await folder.stat()
    if (dev !== disk) throw new Error('Another disk is mounted inside this copy.')
    const base = `/proc/self/fd/${folder.fd}`
    // Some tools take the rights away from their folders.
    if ((mode & 0o700) !== 0o700) await chmod(base, 0o700)
    const entries = await readdir(base, { withFileTypes: true, encoding: 'buffer' })
    const files = entries.filter((entry) => !entry.isDirectory())
    const inIt = Buffer.from(`${base}/`)
    await together(files, (file) => drop(Buffer.concat([inIt, file.name]), wayOf(file.name)))
    for (const { name: one } of entries.filter((entry) => entry.isDirectory()))
      await removeTree(base, one, disk, mayGo, wayOf(one))
  } finally {
    await folder.close()
  }
  await rmdir(own).catch(gone)
}
