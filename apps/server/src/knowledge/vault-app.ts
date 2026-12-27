import { z } from 'zod'
import type { MemoryKept } from '@score/contract'
import { HttpError } from '../errors.ts'
import { bytesAt, deletedSince, type DeletedNote } from './git-deleted.ts'
import { parseWikilinks } from './links.ts'
import { holdsOlder } from './memory/git-look.ts'
import { versionsOf } from './memory/versions.ts'
import { withPlaceholders } from './note-images.ts'
import { etagOf, hashContent, MAX_NOTE_BYTES, noteTitle, parseNote, parseNotePath } from './note.ts'
import type { NoteGuard } from './vault-types.ts'
import type { VaultRuntime } from './vault-runtime.ts'

// What the app on a phone asks of Knowledge beside what the page asks (decision 238). No right is changed here.

/** A note as its file is now. */
export interface NoteFile {
  path: string
  etag: string
  raw: string
  /** False: it isn't clean UTF-8, so writing `raw` back would change other bytes too. */
  clean: boolean
}
export interface LinkedFrom {
  path: string
  title: string
  /** The line of that note with the link. */
  line: string
  mtimeMs: number
}

const LINKED_MAX = 100
const LINE_MAX = 300
export const DELETED_DAYS = 30
const DELETED_MAX = 50
const LinkedRow = z.object({
  path: z.string(),
  title: z.string(),
  mtime_ms: z.number(),
  target: z.string(),
})

/** The line around `at`, around it too when the line is long. */
function lineAround(text: string, at: number): string {
  const from = text.lastIndexOf('\n', at - 1) + 1
  const end = text.indexOf('\n', at)
  const line = text.slice(from, end === -1 ? text.length : end)
  const start = Math.max(0, Math.min(at - from - LINE_MAX / 3, line.length - LINE_MAX))
  return line
    .slice(start, start + LINE_MAX)
    .toWellFormed()
    .trim()
}

export const appMethods = {
  /** Throws when the file isn't the one that somebody saw, or when they may not change it any more. Nothing may wait after it. */
  async assertAsSeen(this: VaultRuntime, abs: string, guard: NoteGuard): Promise<void> {
    if (guard.etag !== undefined) {
      const now = (await this.currentHashes(abs)).map((hash) => hash && etagOf(hash))
      if (!now.includes(guard.etag))
        throw new HttpError(412, 'precondition_failed', 'The note changed after you opened it.', {
          etag: now.at(-1) ?? null,
        })
    }
    guard.assertStill?.()
  },

  async noteFile(this: VaultRuntime, input: string): Promise<NoteFile> {
    const rel = parseNotePath(input)
    const { abs, stat } = await this.lookup(rel.split('/'))
    if (!stat) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
    if (!stat.isFile()) throw new HttpError(400, 'not_a_note', 'That isn’t a note.')
    const bytes = await this.readContainedBuffer(abs, MAX_NOTE_BYTES)
    const raw = bytes.toString('utf8')
    return { path: rel, etag: etagOf(hashContent(raw)), raw, clean: Buffer.from(raw).equals(bytes) }
  },

  /** The notes with a link to this one, the one that changed last first. */
  async linkedFrom(this: VaultRuntime, input: string): Promise<LinkedFrom[]> {
    const rel = parseNotePath(input)
    const rows = this.options.db.read((sqlite) =>
      z.array(LinkedRow).parse(
        sqlite
          .prepare(
            `SELECT DISTINCT n.path, n.title, n.mtime_ms, l.to_target AS target
             FROM knowledge_links l JOIN knowledge_notes n ON n.path = l.from_path
             WHERE l.to_path = ? AND l.from_path != ? ORDER BY n.mtime_ms DESC, n.path`,
          )
          .all(rel, rel),
      ),
    )
    const found: LinkedFrom[] = []
    for (const path of [...new Set(rows.map((row) => row.path))].slice(0, LINKED_MAX)) {
      const mine = rows.filter((row) => row.path === path)
      const { title, mtime_ms: mtimeMs } = mine[0]!
      // One that went away a moment ago has no line any more.
      const raw = await this.noteFile(path).then(
        (file) => file.raw,
        () => '',
      )
      const text = withPlaceholders(parseNote(raw).body)
      const link = parseWikilinks(text).find((one) => mine.some((row) => row.target === one.target))
      found.push({ path, title, line: link ? lineAround(text, link.start) : '', mtimeMs })
    }
    return found
  },

  /** What was deleted in the last 30 days and can come back: nothing stands at its place, and no agent remembers it. */
  async deletedNotes(this: VaultRuntime): Promise<(DeletedNote & { title: string })[]> {
    const since = new Date(this.now() - DELETED_DAYS * 86_400_000)
    const gone = await this.serial(() => deletedSince(this.git, since))
    const items: (DeletedNote & { title: string })[] = []
    for (const one of gone) {
      if (items.length === DELETED_MAX) break
      let path
      try {
        path = parseNotePath(one.path)
        if (this.inMemory(path) || (await this.lookup(path.split('/'))).stat) continue
      } catch {
        continue // No place for a note any more.
      }
      const bytes = await bytesAt(this.git, path, one.commit)
      if (bytes === null) continue
      const { frontmatter, body } = parseNote(bytes.toString('utf8'))
      items.push({ ...one, path, title: noteTitle(path, frontmatter, body) })
    }
    return items
  },

  /** Whether Git has an older copy of any of these notes of memory. */
  memoryInGit(this: VaultRuntime, notes: readonly NoteFile[]): Promise<MemoryKept['git']> {
    if (notes.length === 0) return Promise.resolve('no')
    return this.serial(async () => {
      const versions = this.options.db.read((sqlite) =>
        notes.flatMap(({ path }) => versionsOf(sqlite, path)),
      )
      const places = versions.flatMap((one) => (one.git_path === null ? [] : [one.git_path]))
      return holdsOlder(
        this.git,
        [...new Set([...notes.map(({ path }) => path), ...places])],
        [...new Set([...notes.map(({ raw }) => raw), ...versions.map(({ text }) => text)])],
      )
    })
  },
}

export type AppMethods = typeof appMethods
