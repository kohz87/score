import { constants as C } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from '../../errors.ts'
import { SWITCHING } from '../git/box-copy.ts'
import { makeAgentWorkspace } from '../../workspace/base.ts'
import type { RootPolicy } from '../../workspace/policy.ts'
import { WorkspaceAccess, type DirHandle } from '../../workspace/workspace-access.ts'

// Score's own place for copies of projects (decision 239): `<folder of the agents' workspaces>/_copies/<id>`. No agent's id begins
// with `_`. Agents write in these folders, so what is made or removed here is reached from a folder that is held open, and no
// link is followed.

export const COPIES = '_copies'
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** Only a handle, also on a folder without any rights. Node has no name for it. */
const O_PATH = 0o10000000
const FOLDER = O_PATH | C.O_DIRECTORY | C.O_NOFOLLOW
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

const heldOpen = (folder: string): Promise<DirHandle> =>
  new WorkspaceAccess(folder, []).acquireDir(folder)

/** The place itself, made when it isn't there. */
export async function copiesPlace(base: string, policy: RootPolicy): Promise<string> {
  const place = await makeAgentWorkspace(base, COPIES, policy, { mode: 0o700 })
  if (place !== path.join(await realpath(base), COPIES))
    throw new HttpError(
      ...([409, 'conflict'] as const),
      `Score’s folder for copies, ${path.join(base, COPIES)}, is a link to another place, so Score doesn’t use it.`,
    )
  return place
}

/** An empty folder that wasn't there. */
export async function makeCopyFolder(place: string, id: string): Promise<void> {
  const held = await heldOpen(place)
  await mkdir(`${held.base}/${id}`, { mode: 0o700 }).finally(() => held.close())
}

/** Whether something lies there; a link counts. */
export const isThere = (root: string): Promise<boolean> =>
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
export const placeIsThere = (root: string): Promise<boolean> => isThere(path.dirname(root))

/** Whether a new branch was being taken when Git was stopped: the box's note says so (`box-copy.ts`). */
export async function isHalfSwitched(root: string): Promise<boolean> {
  if (!(await isThere(path.join(root, '.git')))) return false
  const git = await heldOpen(path.join(root, '.git'))
  return isThere(`${git.base}/${SWITCHING}`).finally(() => git.close())
}

/** Removes a copy with all that is in it. Of a link only the link goes, and another disk is left alone. */
export async function removeCopy(root: string, id: string): Promise<void> {
  const place = path.dirname(root)
  if (!ID.test(id) || path.basename(root) !== id || path.basename(place) !== COPIES)
    throw new Error('This isn’t a copy of Score’s.')
  // Away, and so perhaps the copy isn't gone.
  if (!(await isThere(place))) throw new Error('Score’s folder for copies isn’t there.')
  const held = await heldOpen(place)
  try {
    await removeTree(held.base, Buffer.from(id), (await lstat(`${held.base}/.`)).dev)
  } finally {
    await held.close()
  }
}

/** Removed at the same time. */
const TOGETHER = 32

/** Names are bytes: not every one is UTF-8. `disk`: the only one that anything is removed from. */
export async function removeTree(parent: string, name: Buffer, disk: number): Promise<void> {
  const own = Buffer.concat([Buffer.from(`${parent}/`), name])
  const gone = (error: unknown) => {
    if (codeOf(error) !== 'ENOENT') throw error
  }
  let folder
  try {
    folder = await open(own, FOLDER)
  } catch (error) {
    if (['ENOTDIR', 'ELOOP'].includes(codeOf(error) ?? '')) return unlink(own).catch(gone)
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
    for (let n = 0; n < files.length; n += TOGETHER)
      await Promise.all(
        files
          .slice(n, n + TOGETHER)
          .map((file) => unlink(Buffer.concat([inIt, file.name])).catch(gone)),
      )
    for (const entry of entries) if (entry.isDirectory()) await removeTree(base, entry.name, disk)
  } finally {
    await folder.close()
  }
  await rmdir(own).catch(gone)
}
