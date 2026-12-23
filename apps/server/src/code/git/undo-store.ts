import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'
import type { GitDiscardedList } from '@score/contract'
import { z } from 'zod'
import { nameOf } from './git-parse.ts'

// What "Discard" took away, for 7 days (RT.U4-4). In Score's own folder and never in the person's: an agent there could change
// it. The name of a copy says until when it is kept.

export const UNDO_MS = 7 * 24 * 60 * 60_000
const MAX_BYTES = 64 * 1024 * 1024
/** Beside a copy: what the list says of it, so that nobody has to unpack 64 MB for a line. */
const NOTE = '.names'
const NAME = /^(\d{13})-[0-9a-f-]{36}$/

const deflate = promisify(deflateRaw)
const inflate = promisify(inflateRaw)

export interface UndoStore {
  /** On the disk, and safe from a power cut, before it answers. `folder`: its key. */
  keep(
    folder: string,
    copy: string,
    paths: readonly string[],
  ): Promise<{ id: string; until: string }>
  /** Null: there is none, or its time is over. */
  read(folder: string, id: string): Promise<Buffer | null>
  /** Those that weren't used, the newest first. */
  list(folder: string): Promise<GitDiscardedList['discarded']>
  /** It is back, or was never gone: not in the list any more. `read` still has it, for whoever asks a second time. */
  used(folder: string, id: string): Promise<void>
  /** Removes those whose time is over, of every folder. Each `keep` does it too. */
  tidy(): Promise<void>
}

const Note = z.object({ path: z.string().min(1), count: z.int().positive(), used: z.boolean() })
type Note = z.infer<typeof Note>
/** Of a copy from before there were notes (RT.U4-4). */
const Copy = z.array(z.object({ path: z.string() })).min(1)

/** `home`: Score's own folder. */
export function createUndoStore(home: string, clock: () => number = Date.now): UndoStore {
  const base = path.join(home, 'code', 'undo')
  const untilOf = (id: string) => Number(NAME.exec(id)?.[1] ?? 0)

  async function tidy(): Promise<void> {
    for (const folder of await readdir(base).catch(() => []))
      for (const name of await readdir(path.join(base, folder)).catch(() => []))
        if (untilOf(name.replace(NOTE, '')) <= clock())
          await rm(path.join(base, folder, name), { force: true })
  }

  const fileOf = (folder: string, id: string) => path.join(base, folder, id)
  /** Only for the list: when it can't be written, the copy itself says what it holds. */
  const write = (folder: string, id: string, note: Note) =>
    writeFile(fileOf(folder, id) + NOTE, JSON.stringify(note), { mode: 0o600 }).catch(
      () => undefined,
    )
  async function noteOf(folder: string, id: string): Promise<Note | null> {
    try {
      return Note.parse(JSON.parse(await readFile(fileOf(folder, id) + NOTE, 'utf8')))
    } catch {
      // None, or half of one.
    }
    try {
      const text = await inflate(await readFile(fileOf(folder, id)), { maxOutputLength: MAX_BYTES })
      const items = Copy.parse(JSON.parse(text.toString('utf8')))
      const note = { path: nameOf(items[0]!.path) ?? '?', count: items.length, used: false }
      await write(folder, id, note)
      return note
    } catch {
      return null
    }
  }

  return {
    tidy,
    async list(folder) {
      const names = await readdir(path.join(base, folder)).catch(() => [])
      const ids = names.filter((name) => untilOf(name) > clock()).sort()
      const notes = await Promise.all(ids.map((id) => noteOf(folder, id)))
      return ids
        .flatMap((id, n) => {
          const note = notes[n]
          if (!note || note.used) return []
          const until = new Date(untilOf(id)).toISOString()
          return [{ id, until, path: note.path, count: note.count }]
        })
        .reverse()
    },
    async used(folder, id) {
      const note = untilOf(id) > clock() ? await noteOf(folder, id) : null
      if (note) await write(folder, id, { ...note, used: true })
    },
    async keep(folder, copy, paths) {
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
      await write(folder, id, { path: paths[0]!, count: paths.length, used: false })
      return { id, until: new Date(until).toISOString() }
    },
    async read(folder, id) {
      if (untilOf(id) <= clock()) return null
      try {
        const bytes = await readFile(fileOf(folder, id))
        return await inflate(bytes, { maxOutputLength: MAX_BYTES })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
  }
}
