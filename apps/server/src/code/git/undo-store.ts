import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'

// What "Discard" took away, for 7 days (RT.U4-4). In Score's own folder and never in the person's: an agent there could change
// it. The name of a copy says until when it is kept.

export const UNDO_MS = 7 * 24 * 60 * 60_000
const MAX_BYTES = 64 * 1024 * 1024
const NAME = /^(\d{13})-[0-9a-f-]{36}$/

const deflate = promisify(deflateRaw)
const inflate = promisify(inflateRaw)

export interface UndoStore {
  /** On the disk, and safe from a power cut, before it answers. `folder`: its key. */
  keep(folder: string, copy: string): Promise<{ id: string; until: string }>
  /** Null: there is none, or its time is over. */
  read(folder: string, id: string): Promise<Buffer | null>
  /** Removes those whose time is over, of every folder. Each `keep` does it too. */
  tidy(): Promise<void>
}

/** `home`: Score's own folder. */
export function createUndoStore(home: string, clock: () => number = Date.now): UndoStore {
  const base = path.join(home, 'code', 'undo')
  const untilOf = (id: string) => Number(NAME.exec(id)?.[1] ?? 0)

  async function tidy(): Promise<void> {
    for (const folder of await readdir(base).catch(() => []))
      for (const name of await readdir(path.join(base, folder)).catch(() => []))
        if (untilOf(name) <= clock()) await rm(path.join(base, folder, name), { force: true })
  }

  return {
    tidy,
    async keep(folder, copy) {
      await tidy()
      const until = clock() + UNDO_MS
      const id = `${until}-${randomUUID()}`
      const inside = path.join(base, folder)
      await mkdir(inside, { recursive: true, mode: 0o700 })
      const bytes = await deflate(copy)
      const file = await open(path.join(inside, id), 'wx', 0o600)
      try {
        await file.writeFile(bytes)
        await file.sync()
      } finally {
        await file.close()
      }
      const entry = await open(inside, 'r')
      await entry.sync().finally(() => entry.close())
      return { id, until: new Date(until).toISOString() }
    },
    async read(folder, id) {
      if (untilOf(id) <= clock()) return null
      try {
        const bytes = await readFile(path.join(base, folder, id))
        return await inflate(bytes, { maxOutputLength: MAX_BYTES })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
  }
}
