import { constants as C } from 'node:fs'
import { mkdir, open, readdir, rmdir, unlink, type FileHandle } from 'node:fs/promises'
import { HttpError } from '../../errors.ts'
import { TRANSFER_FOLDER } from './box-transfer.ts'

// The one file that goes between a folder of agents and Score (RT.U4-5). Agents may write there at any moment, so no link is
// followed on the way: each folder is opened from the one before it, and what was opened stays that folder whatever its name
// leads to by now. What the file holds is checked by whoever takes it over.

const FOLDER = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW
const PIECE = 1024 * 1024

const notThere = () =>
  new HttpError(
    ...([409, 'conflict'] as const),
    'The commits were changed on their way out of this folder, so nothing was done. Try again.',
  )
const tooLarge = () =>
  new HttpError(
    ...([409, 'conflict'] as const),
    'These commits are too large for Code. Use your own terminal.',
  )

/** A name in a folder that is open. Without `/proc` there is no way that is safe from links. */
const at = (folder: FileHandle, name: string): string => `/proc/self/fd/${folder.fd}/${name}`

async function inTransferFolder<T>(
  root: string,
  make: boolean,
  work: (folder: FileHandle) => Promise<T>,
): Promise<T> {
  const opened: FileHandle[] = []
  try {
    const top = await open(root, FOLDER)
    opened.push(top)
    const git = await open(at(top, '.git'), FOLDER)
    opened.push(git)
    if (make)
      await mkdir(at(git, TRANSFER_FOLDER), { mode: 0o700 }).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      })
    const folder = await open(at(git, TRANSFER_FOLDER), FOLDER)
    opened.push(folder)
    return await work(folder)
  } finally {
    for (const one of opened.reverse()) await one.close()
  }
}

/** Counted as it goes: a file can grow while it is read. */
async function copy(from: FileHandle, to: FileHandle, most: number): Promise<void> {
  const piece = Buffer.allocUnsafe(PIECE)
  for (let size = 0; ;) {
    const { bytesRead } = await from.read(piece, 0, PIECE, null)
    if (bytesRead === 0) return
    size += bytesRead
    if (size > most) throw tooLarge()
    await to.writeFile(piece.subarray(0, bytesRead))
  }
}

const EXPECTED = ['ENOENT', 'ENOTDIR', 'ELOOP', 'EEXIST', 'ENXIO', 'EACCES', 'EISDIR']
const refused = (error: unknown): unknown =>
  EXPECTED.includes((error as NodeJS.ErrnoException).code ?? '') ? notThere() : error

/** Copies `name` to `target`, a new file of Score's, and removes it from the folder. */
export async function takeOut(
  root: string,
  name: string,
  target: string,
  most: number,
): Promise<void> {
  try {
    await inTransferFolder(root, false, async (folder) => {
      try {
        const from = await open(at(folder, name), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
        try {
          const found = await from.stat()
          if (!found.isFile()) throw notThere()
          const to = await open(target, 'wx', 0o600)
          await copy(from, to, most).finally(() => to.close())
        } finally {
          await from.close()
        }
      } finally {
        await unlink(at(folder, name)).catch(() => undefined)
      }
    })
  } catch (error) {
    throw refused(error)
  }
}

/** Copies `source`, a file of Score's, into the folder as a new file `name`. */
export async function putIn(root: string, name: string, source: string): Promise<void> {
  try {
    await inTransferFolder(root, true, async (folder) => {
      const from = await open(source, 'r')
      try {
        const to = await open(
          at(folder, name),
          C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW,
          0o600,
        )
        await copy(from, to, Infinity).finally(() => to.close())
      } finally {
        await from.close()
      }
    })
  } catch (error) {
    throw refused(error)
  }
}

const missing = (error: unknown): void => {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw refused(error)
}
async function inGit<T>(root: string, work: (git: FileHandle) => Promise<T>): Promise<T> {
  const top = await open(root, FOLDER)
  try {
    const git = await open(at(top, '.git'), FOLDER)
    return await work(git).finally(() => git.close())
  } finally {
    await top.close()
  }
}
/** Nothing of Score's lies in `.git` any more. */
export async function dropTransferFolder(root: string): Promise<void> {
  await inTransferFolder(root, false, async (folder) => {
    for (const name of await readdir(at(folder, '.'))) await unlink(at(folder, name))
  }).catch(missing)
  await inGit(root, (git) => rmdir(at(git, TRANSFER_FOLDER))).catch(missing)
}
/** For a folder that must be afterwards what it was: with the empty folder of an earlier push, or without one. */
export async function keepTransferFolder<T>(root: string, work: () => Promise<T>): Promise<T> {
  const was = await inTransferFolder(root, false, async () => true).catch((error: unknown) => {
    missing(error)
    return false
  })
  try {
    return await work()
  } finally {
    if (was) await inTransferFolder(root, true, async () => undefined)
    else await dropTransferFolder(root)
  }
}

/** After a box that didn't come to it. */
export const dropFile = (root: string, name: string): Promise<void> =>
  inTransferFolder(root, false, (folder) => unlink(at(folder, name))).catch(() => undefined)
