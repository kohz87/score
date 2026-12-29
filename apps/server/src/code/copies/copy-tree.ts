import { constants as C } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, open, readdir, readlink, symlink } from 'node:fs/promises'
import { together } from './together.ts'

// A copy of files and folders as they lie on the disk, for what Score keeps on another one (decision 259): names as bytes, links as
// links, rights and times too, and each file is on the disk before this ends. What agents wrote is read here, so no link is followed.

const O_PATH = 0o10000000
const below = (folder: string, name: Buffer) => Buffer.concat([Buffer.from(`${folder}/`), name])

async function copyOne(from: Buffer, to: Buffer): Promise<void> {
  const held = await open(from, O_PATH | C.O_NOFOLLOW)
  try {
    const { mode, atime, mtime } = await held.stat()
    const file = `/proc/self/fd/${held.fd}`
    const isShut = (mode & 0o400) === 0
    if (isShut) await chmod(file, mode | 0o400)
    try {
      await copyFile(file, to, C.COPYFILE_EXCL)
    } finally {
      if (isShut) await chmod(file, mode)
    }
    const made = await open(to, C.O_RDONLY | C.O_NOFOLLOW)
    try {
      await made.chmod(mode & 0o7777)
      await made.utimes(atime, mtime)
      await made.sync()
    } finally {
      await made.close()
    }
  } finally {
    await held.close()
  }
}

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
  const source = await open(from, O_PATH | C.O_DIRECTORY | C.O_NOFOLLOW)
  const isShut = (st.mode & 0o500) !== 0o500
  const base = `/proc/self/fd/${source.fd}`
  try {
    const made = await open(to, O_PATH | C.O_DIRECTORY | C.O_NOFOLLOW)
    try {
      if (isShut) await chmod(base, st.mode | 0o500)
      const place = `/proc/self/fd/${made.fd}`
      const entries = await readdir(base, { withFileTypes: true, encoding: 'buffer' })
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
  } finally {
    if (isShut) await chmod(base, st.mode)
    await source.close()
  }
}
