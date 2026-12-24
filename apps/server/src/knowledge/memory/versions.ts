import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeAuthor, KnowledgeCommit } from '@score/contract'
import { z } from 'zod'
import { redactKeys } from '../../redact-keys.ts'
import { authorFromColumn, authorToColumn } from '../note.ts'
import { changeWords, factsOf, hashOfFact, withoutFact } from './lines.ts'

// The history of memory notes, apart from Git, so that forgetting can take a text out of it (RT.U2-13). The only SQL on
// `memory_versions`.

const RowSchema = z.object({
  id: z.int(),
  path: z.string(),
  at: z.string(),
  author: z.string(),
  run_id: z.string().nullable(),
  hash: z.string(),
  text: z.string(),
  git_blob: z.string().nullable(),
  git_path: z.string().nullable(),
})
export type MemoryVersion = z.infer<typeof RowSchema>

export interface NewVersion {
  path: string
  at: string
  author: KnowledgeAuthor
  runId?: string | null | undefined
  hash: string
  text: string
  git?: { blob: string; path: string }
}

/** Marks that the file is not there any more. When it comes back, its history goes on. */
const GONE = ''
/** How long the history waits for a file that somebody took away outside of Score: a folder may only be unplugged. */
export const GONE_DAYS = 7
const DAY_MS = 86_400_000

/** Oldest first. */
export const versionsOf = (sqlite: DatabaseSync, path: string): MemoryVersion[] =>
  sqlite
    .prepare('SELECT * FROM memory_versions WHERE path = ? ORDER BY at, id')
    .all(path)
    .map((row) => RowSchema.parse(row))

export function addVersion(sqlite: DatabaseSync, version: NewVersion): void {
  const { path, at, author, runId, hash, text, git } = version
  sqlite
    .prepare(
      `INSERT INTO memory_versions (path, at, author, run_id, hash, text, git_blob, git_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...([path, at, authorToColumn(author), runId ?? null, hash] as const),
      ...([redactKeys(text), git?.blob ?? null, git?.path ?? null] as const),
    )
}

const newestHash = (sqlite: DatabaseSync, path: string): string | undefined =>
  (
    sqlite
      .prepare('SELECT hash FROM memory_versions WHERE path = ? ORDER BY at DESC, id DESC LIMIT 1')
      .get(path) as { hash: string } | undefined
  )?.hash

/** The file as it is now, unless its newest version is just that. */
export function keepVersion(sqlite: DatabaseSync, version: NewVersion): void {
  if (newestHash(sqlite, version.path) !== version.hash) addVersion(sqlite, version)
}

/** The file isn't there any more, and Score didn't take it away. */
export function markGone(sqlite: DatabaseSync, path: string, at: string): void {
  const newest = newestHash(sqlite, path)
  if (newest !== undefined && newest !== GONE)
    addVersion(sqlite, { path, at, author: 'outside', hash: GONE, text: '' })
}

export function dropVersions(sqlite: DatabaseSync, path: string): void {
  sqlite.prepare('DELETE FROM memory_versions WHERE path = ?').run(path)
}

/**
 * A note that leaves Memory is an ordinary one: what it was while it was private goes. Where Git has it from an earlier time stays
 * known, under its new name: when it comes back and is forgotten, that is where to look.
 */
export function keepGitOnly(sqlite: DatabaseSync, from: string, to: string): void {
  sqlite.prepare('DELETE FROM memory_versions WHERE path = ? AND git_blob IS NULL').run(from)
  moveVersions(sqlite, from, to)
}

export function moveVersions(sqlite: DatabaseSync, from: string, to: string): void {
  sqlite.prepare('UPDATE memory_versions SET path = ? WHERE path = ?').run(to, from)
}

/** What was taken away long enough ago is gone for good. */
export function dropOldGone(sqlite: DatabaseSync, now: number): void {
  sqlite
    .prepare(
      `DELETE FROM memory_versions WHERE path IN (
         SELECT path FROM memory_versions v WHERE hash = ? AND at < ? AND NOT EXISTS (
           SELECT 1 FROM memory_versions n WHERE n.path = v.path AND (n.at, n.id) > (v.at, v.id)))`,
    )
    .run(GONE, new Date(now - GONE_DAYS * DAY_MS).toISOString())
}

/** Takes one fact out of every version. Answers with those that had it, as they were. */
export function scrubFact(sqlite: DatabaseSync, path: string, hash: string): MemoryVersion[] {
  const had = versionsOf(sqlite, path).filter(({ text }) =>
    factsOf(text).some((fact) => hashOfFact(fact) === hash),
  )
  const write = sqlite.prepare(
    'UPDATE memory_versions SET text = ?, git_blob = NULL, git_path = NULL WHERE id = ?',
  )
  for (const { id, text } of had) write.run(withoutFact(text, hash), id)
  return had
}

/** A version's id in the form the page has for one of Git. */
const shownId = (id: number): string => id.toString(16).padStart(8, '0')

/** Newest first, each with what it changed. A version that a fact was taken out of may say what the one before says: left out. */
export function historyOf(sqlite: DatabaseSync, path: string): KnowledgeCommit[] {
  let before: string | null = null
  const items: KnowledgeCommit[] = []
  for (const { id, at, author, hash, text } of versionsOf(sqlite, path)) {
    if (hash === GONE)
      items.push({ commit: shownId(id), at, author: 'outside', message: 'The file was taken away' })
    else if (text !== before) {
      const message = changeWords(before, text)
      items.push({
        commit: shownId(id),
        at,
        author: authorFromColumn(author) ?? 'outside',
        message,
      })
      before = text
    }
  }
  return items.reverse()
}

export function versionText(sqlite: DatabaseSync, path: string, commit: string): string | null {
  const found = versionsOf(sqlite, path).find(({ id }) => shownId(id) === commit)
  return found && found.hash !== GONE ? found.text : null
}

const ChatRow = z.object({ room_id: z.string(), name: z.string() })

/** The chat a note was first written in. */
export function chatOf(
  sqlite: DatabaseSync,
  path: string,
): { roomId: string; name: string } | null {
  const row = sqlite
    .prepare(
      `SELECT r.id AS room_id, r.name FROM memory_versions v
       JOIN message_runs m ON m.run_id = v.run_id JOIN rooms r ON r.id = m.room_id
       WHERE v.path = ? ORDER BY v.at, v.id LIMIT 1`,
    )
    .get(path)
  if (row === undefined) return null
  const { room_id: roomId, name } = ChatRow.parse(row)
  return { roomId, name }
}
