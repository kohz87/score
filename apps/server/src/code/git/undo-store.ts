import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { GitDiscardedList } from '@score/contract'
import { z } from 'zod'
import { createKeptCopies, KEEP_COPY_MS, untilOf } from '../kept-copies.ts'
import { nameOf } from './git-parse.ts'

// What "Discard" took away, for 7 days (RT.U4-4), and the list of it.

export const UNDO_MS = KEEP_COPY_MS
/** Beside a copy: what the list says of it, so that nobody has to unpack 64 MB for a line. */
const NOTE = '.names'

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
  const copies = createKeptCopies(base, clock)
  const { fileOf } = copies
  const tidy = () => copies.tidy(NOTE)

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
      const items = Copy.parse(JSON.parse(String(await copies.read(folder, id))))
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
      const { id, until } = await copies.put(folder, copy)
      await write(folder, id, { path: paths[0]!, count: paths.length, used: false })
      return { id, until: new Date(until).toISOString() }
    },
    read: copies.read,
  }
}
