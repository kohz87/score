import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { deflateRaw, inflateRaw } from 'node:zlib'

// Copies of what was in a person's folder, for a while: what Git discarded, and what stood in a file before an agent wrote it.
// In Score's own folder and never in the person's: an agent there could change it. The name of a copy says until when it is
// kept, so tidying needs nothing else.

export const KEEP_COPY_MS = 7 * 24 * 60 * 60_000
const MAX_BYTES = 64 * 1024 * 1024
const NAME = /^(\d{13})-[0-9a-f-]{36}$/

const deflate = promisify(deflateRaw)
const inflate = promisify(inflateRaw)

/** Until when a copy is kept; 0 for what is none. */
export const untilOf = (id: string): number => Number(NAME.exec(id)?.[1] ?? 0)

export interface KeptCopies {
  /** On the disk, and safe from a power cut, before it answers. `size`: what it takes there. */
  put(folder: string, copy: Buffer | string): Promise<{ id: string; until: number; size: number }>
  /** Null: there is none, or its time is over. */
  read(folder: string, id: string): Promise<Buffer | null>
  drop(folder: string, id: string): Promise<void>
  /** Every name in every folder, those beside a copy too. */
  names(): Promise<{ folder: string; name: string }[]>
  /** Removes those whose time is over. `beside`: the end of the name of what lies beside a copy, and goes with it. */
  tidy(beside?: string): Promise<void>
  fileOf(folder: string, id: string): string
}

/** `base`: a folder of Score's own, for these alone. In it is one for each `folder`, by its key. */
export function createKeptCopies(base: string, clock: () => number): KeptCopies {
  const fileOf = (folder: string, id: string) => path.join(base, folder, id)
  const drop = (folder: string, id: string) => rm(fileOf(folder, id), { force: true })
  async function names() {
    const all: { folder: string; name: string }[] = []
    for (const folder of await readdir(base).catch(() => []))
      for (const name of await readdir(path.join(base, folder)).catch(() => []))
        all.push({ folder, name })
    return all
  }
  return {
    ...{ fileOf, drop, names },
    async tidy(beside = '') {
      for (const { folder, name } of await names())
        if (untilOf(name.replace(beside, '')) <= clock()) await drop(folder, name)
    },
    async put(folder, copy) {
      const until = clock() + KEEP_COPY_MS
      const id = `${until}-${randomUUID()}`
      const inside = path.join(base, folder)
      await mkdir(inside, { recursive: true, mode: 0o700 })
      const bytes = await deflate(copy)
      const file = await open(fileOf(folder, id), 'wx', 0o600)
      try {
        await file.writeFile(bytes)
        await file.sync()
      } catch (error) {
        // Half a copy is none, and on a full disk it is in the way.
        await drop(folder, id).catch(() => undefined)
        throw error
      } finally {
        await file.close()
      }
      const entry = await open(inside, 'r')
      await entry.sync().finally(() => entry.close())
      return { id, until, size: bytes.length }
    },
    async read(folder, id) {
      if (untilOf(id) <= clock()) return null
      try {
        return await inflate(await readFile(fileOf(folder, id)), { maxOutputLength: MAX_BYTES })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
  }
}
