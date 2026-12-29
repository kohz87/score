import { constants as C, type Dirent, type Stats } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, open, readdir, readlink, symlink, type FileHandle } from 'node:fs/promises' // prettier-ignore
import { together } from './together.ts'

// A copy of files and folders as they lie on the disk, for what Score keeps on another one (decision 259): names as bytes, links as
// links, rights and times too, and each file is on the disk before this ends. Before the first goes, the two are compared again. What agents wrote is read here, so no link is followed.

const O_PATH = 0o10000000
const below = (folder: string, name: Buffer) => Buffer.concat([Buffer.from(`${folder}/`), name])

/** For as long as `work` reads it a file without rights has them. */
async function readably<T>(from: Buffer, work: (file: string, st: Stats) => Promise<T>) {
  const held = await open(from, O_PATH | C.O_NOFOLLOW)
  try {
    const st = await held.stat()
    const file = `/proc/self/fd/${held.fd}`
    const isShut = (st.mode & 0o400) === 0
    if (isShut) await chmod(file, st.mode | 0o400)
    try {
      return await work(file, st)
    } finally {
      if (isShut) await chmod(file, st.mode)
    }
  } finally {
    await held.close()
  }
}
/** The same for a folder: `base` leads to it whatever lies at its name by then. */
async function inFolder(
  from: Buffer,
  work: (base: string, entries: Dirent<Buffer>[]) => Promise<void>,
) {
  const held = await open(from, O_PATH | C.O_DIRECTORY | C.O_NOFOLLOW)
  try {
    const { mode } = await held.stat()
    const base = `/proc/self/fd/${held.fd}`
    const isShut = (mode & 0o500) !== 0o500
    try {
      if (isShut) await chmod(base, mode | 0o500)
      await work(base, await readdir(base, { withFileTypes: true, encoding: 'buffer' }))
    } finally {
      if (isShut) await chmod(base, mode)
    }
  } finally {
    await held.close()
  }
}

const copyOne = (from: Buffer, to: Buffer): Promise<void> =>
  readably(from, async (file, { mode, atime, mtime }) => {
    await copyFile(file, to, C.COPYFILE_EXCL)
    const made = await open(to, C.O_RDONLY | C.O_NOFOLLOW)
    try {
      await made.chmod(mode & 0o7777)
      await made.utimes(atime, mtime)
      await made.sync()
    } finally {
      await made.close()
    }
  })

/**
 * `leave`: ways from `from`, as latin1, that stay out with all that is in them. `disk`: the only one that is read; anything else rejects,
 * for a part of it would be missing.
 */
export async function copyTree(
  from: Buffer,
  to: Buffer,
  disk: number,
  leave: ReadonlySet<string>,
  way = '',
): Promise<void> {
  const st = await lstat(from)
  if (st.dev !== disk) throw new Error('Another disk is mounted inside this copy.')
  if (st.isSymbolicLink()) return symlink(await readlink(from, { encoding: 'buffer' }), to)
  if (st.isFile()) return copyOne(from, to)
  // Pipes and sockets have nothing in them.
  if (!st.isDirectory()) return
  await mkdir(to, { mode: 0o700 })
  await inFolder(from, async (base, entries) => {
    const made = await open(to, O_PATH | C.O_DIRECTORY | C.O_NOFOLLOW)
    try {
      const place = `/proc/self/fd/${made.fd}`
      const one = ({ name }: { name: Buffer }) => {
        const at = `${way}${name.toString('latin1')}`
        if (leave.has(at)) return Promise.resolve()
        return copyTree(below(base, name), below(place, name), disk, leave, `${at}/`)
      }
      await together(entries.filter((entry) => !entry.isDirectory()), one) // prettier-ignore
      for (const entry of entries) if (entry.isDirectory()) await one(entry)
      await chmod(place, (st.mode & 0o7777) | 0o700)
    } finally {
      await made.close()
    }
  })
}

/** Everything that `copyTree` would copy, each with its way from there. */
export async function walkTree(
  from: Buffer,
  leave: ReadonlySet<string>,
  visit: (at: Buffer, way: string, st: Stats) => Promise<void> | void,
  way = '',
): Promise<void> {
  const st = await lstat(from)
  await visit(from, way, st)
  if (!st.isDirectory()) return
  await inFolder(from, async (base, entries) => {
    const one = async ({ name }: { name: Buffer }) => {
      const at = `${way === '' ? '' : `${way}/`}${name.toString('latin1')}`
      if (!leave.has(at)) await walkTree(below(base, name), leave, visit, at)
    }
    await together(entries.filter((entry) => !entry.isDirectory()), one) // prettier-ignore
    for (const entry of entries) if (entry.isDirectory()) await one(entry)
  })
}
const BLOCK = 4096
/** At most so much is written by `copyTree`: a file with several names is written for each, and one with holes without them. */
export async function bytesToWrite(from: Buffer, leave: ReadonlySet<string>): Promise<number> {
  let bytes = 0
  await walkTree(from, leave, (_at, _way, st) => {
    bytes += Math.max(st.size, st.blocks * 512) + BLOCK
  })
  return bytes
}

const PIECE = 256 * 1024
/** Whether a file or link has the same in it as the other; what isn't there is never the same. */
export async function isSame(one: Buffer, other: Buffer): Promise<boolean> {
  const a = await lstat(one).catch(() => null)
  const b = await lstat(other).catch(() => null)
  if (!a || !b) return false
  if (a.isSymbolicLink() || b.isSymbolicLink()) {
    if (!a.isSymbolicLink() || !b.isSymbolicLink()) return false
    const to = await readlink(one, { encoding: 'buffer' })
    return to.equals(await readlink(other, { encoding: 'buffer' }))
  }
  if (!a.isFile() || !b.isFile() || a.size !== b.size) return false
  return readably(one, (file) => readably(other, (too) => haveSame(file, too)))
}
async function haveSame(one: string, other: string): Promise<boolean> {
  const a = await open(one, C.O_RDONLY)
  try {
    const b = await open(other, C.O_RDONLY)
    try {
      const [mine, theirs] = [Buffer.alloc(PIECE), Buffer.alloc(PIECE)]
      for (let at = 0; ;) {
        const n = await fill(a, mine, at)
        const m = await fill(b, theirs, at)
        if (n !== m || !mine.subarray(0, n).equals(theirs.subarray(0, m))) return false
        if (n < PIECE) return true
        at += n
      }
    } finally {
      await b.close()
    }
  } finally {
    await a.close()
  }
}
async function fill(from: FileHandle, into: Buffer, at: number): Promise<number> {
  let n = 0
  while (n < into.length) {
    const { bytesRead } = await from.read(into, n, into.length - n, at + n)
    if (bytesRead === 0) break
    n += bytesRead
  }
  return n
}
