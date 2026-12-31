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
  git_path: z.string().nullable(),
  thinned: z.int(),
})
export type MemoryVersion = z.infer<typeof RowSchema>

export interface NewVersion {
  path: string
  at: string
  author: KnowledgeAuthor
  runId?: string | null | undefined
  hash: string
  text: string
  gitPath?: string
}

/** Marks that the file is not there any more. When it comes back, its history goes on. */
const GONE = ''
/** How long the history waits for a file that somebody took away outside of Score: a folder may only be unplugged. */
export const GONE_DAYS = 7
const DAY_MS = 86_400_000
/** The editor saves after each pause in typing: the saves of one minute are one version, as they were one commit in Git. */
export const ONE_VERSION_MS = 60_000
/** What the versions of one note may take. More goes only when several authors have their newest one in it. */
export const VERSIONS_BYTES = 4 * 1024 * 1024

/** Oldest first. */
export const versionsOf = (sqlite: DatabaseSync, path: string): MemoryVersion[] =>
  sqlite
    .prepare('SELECT * FROM memory_versions WHERE path = ? ORDER BY at, id')
    .all(path)
    .map((row) => RowSchema.parse(row))

export function addVersion(sqlite: DatabaseSync, version: NewVersion): void {
  const { path, at, author, runId, hash, text, gitPath } = version
  sqlite
    .prepare(
      `INSERT INTO memory_versions (path, at, author, run_id, hash, text, git_path)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...([path, at, authorToColumn(author), runId ?? null, hash] as const),
      ...([redactKeys(text), gitPath ?? null] as const),
    )
}

const newestOf = (sqlite: DatabaseSync, path: string): MemoryVersion | undefined => {
  const row = sqlite
    .prepare('SELECT * FROM memory_versions WHERE path = ? ORDER BY at DESC, id DESC LIMIT 1')
    .get(path)
  return row && RowSchema.parse(row)
}

/** The id of the newest version of all: what comes later has a higher one. */
export const newestId = (sqlite: DatabaseSync): number =>
  z
    .object({ id: z.int() })
    .parse(sqlite.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM memory_versions').get()).id

/** Whether this version only goes on with the typing of the person that made `newest`. */
const goesOn = (newest: MemoryVersion | undefined, { at, author, runId }: NewVersion): boolean =>
  newest !== undefined &&
  author === 'you' &&
  newest.author === authorToColumn('you') &&
  newest.hash !== GONE &&
  newest.run_id === null &&
  newest.git_path === null &&
  (runId ?? null) === null &&
  Math.abs(Date.parse(at) - Date.parse(newest.at)) < ONE_VERSION_MS

/** The file as it is now, unless its newest version is just that. `apart`: never one with the save before. */
export function keepVersion(sqlite: DatabaseSync, version: NewVersion, apart = false): void {
  const newest = newestOf(sqlite, version.path)
  if (newest?.hash === version.hash) return
  if (!apart && goesOn(newest, version))
    // A new id: a forgetting that began before this save must not take it.
    sqlite
      .prepare(
        'UPDATE memory_versions SET id = (SELECT MAX(id) + 1 FROM memory_versions), hash = ?, text = ? WHERE id = ?',
      )
      .run(version.hash, redactKeys(version.text), newest!.id)
  else addVersion(sqlite, version)
  thin(sqlite, version.path, version.author)
}

/** Over the bound the oldest versions of whoever saved now go, never the newest one and never one of somebody else. */
function thin(sqlite: DatabaseSync, path: string, author: KnowledgeAuthor): void {
  const rows = z.array(z.object({ id: z.int(), author: z.string(), bytes: z.int() })).parse(
    sqlite
      .prepare(
        `SELECT id, author, length(CAST(text AS BLOB)) AS bytes FROM memory_versions
         WHERE path = ? ORDER BY at, id`,
      )
      .all(path),
  )
  let bytes = rows.reduce((sum, row) => sum + row.bytes, 0)
  for (const [index, row] of rows.slice(0, -1).entries()) {
    if (bytes <= VERSIONS_BYTES) return
    if (row.author !== authorToColumn(author)) continue
    sqlite.prepare('DELETE FROM memory_versions WHERE id = ?').run(row.id)
    sqlite.prepare('UPDATE memory_versions SET thinned = 1 WHERE id = ?').run(rows[index + 1]!.id)
    bytes -= row.bytes
  }
}

/** The file isn't there any more, and Score didn't take it away. */
export function markGone(sqlite: DatabaseSync, path: string, at: string): void {
  const newest = newestOf(sqlite, path)
  if (newest !== undefined && newest.hash !== GONE)
    addVersion(sqlite, { path, at, author: 'outside', hash: GONE, text: '' })
}

/** `upTo`: only what there was when a forgetting began. */
export function dropVersions(sqlite: DatabaseSync, path: string, upTo?: number): void {
  sqlite
    .prepare('DELETE FROM memory_versions WHERE path = ? AND id <= ?')
    .run(path, upTo ?? Number.MAX_SAFE_INTEGER)
}

/** Nothing is left of it but the mark that its file is gone. */
export function dropIfOnlyGone(sqlite: DatabaseSync, path: string): void {
  if (versionsOf(sqlite, path).every(({ hash }) => hash === GONE)) dropVersions(sqlite, path)
}

export function moveVersions(sqlite: DatabaseSync, from: string, to: string): void {
  sqlite.prepare('UPDATE memory_versions SET path = ? WHERE path = ?').run(to, from)
}

const IS_LAST = `NOT EXISTS (
  SELECT 1 FROM memory_versions n WHERE n.path = v.path AND (n.at, n.id) > (v.at, v.id))`

/** What was taken away long enough ago is gone for good. */
export function dropOldGone(sqlite: DatabaseSync, now: number): void {
  sqlite
    .prepare(
      `DELETE FROM memory_versions WHERE path IN (
         SELECT path FROM memory_versions v WHERE hash = ? AND at < ? AND ${IS_LAST})`,
    )
    .run(GONE, new Date(now - GONE_DAYS * DAY_MS).toISOString())
}

/** The notes in this folder whose file somebody took away outside of Score, each with the version that brings it back. */
export function takenAway(
  sqlite: DatabaseSync,
  folder: string,
): { path: string; at: string; version: string }[] {
  const rows = z.array(z.object({ path: z.string(), at: z.string() })).parse(
    sqlite
      .prepare(
        `SELECT path, at FROM memory_versions v
         WHERE hash = ? AND substr(path, 1, ?) = ? AND ${IS_LAST} ORDER BY path`,
      )
      .all(GONE, folder.length + 1, `${folder}/`),
  )
  return rows.flatMap(({ path, at }) => {
    const last = versionsOf(sqlite, path).findLast(({ hash }) => hash !== GONE)
    return last ? [{ path, at, version: shownId(last.id) }] : []
  })
}

const holds = (text: string, hash: string): boolean =>
  factsOf(text).some((fact) => hashOfFact(fact) === hash)

/** Takes one fact out of every version there was when the forgetting began. */
export function scrubFact(sqlite: DatabaseSync, path: string, hash: string, upTo: number): void {
  const write = sqlite.prepare('UPDATE memory_versions SET text = ? WHERE id = ?')
  for (const { id, text } of versionsOf(sqlite, path))
    if (id <= upTo && holds(text, hash)) write.run(withoutFact(text, hash), id)
}

/**
 * Whether a person put this line there, in Score or in another program: then only a person takes it away for good. Where nobody can
 * tell any more, because the version that brought it was let go, it counts as theirs.
 */
export function isPersonsLine(sqlite: DatabaseSync, path: string, hash: string): boolean {
  let was = false
  let persons = true
  for (const { text, author, thinned } of versionsOf(sqlite, path)) {
    const has = holds(text, hash)
    if (has && !was) {
      const by = authorFromColumn(author)
      persons = thinned === 1 || by === 'you' || by === 'outside' || by === null
    }
    was = has
  }
  return !was || persons
}

const agentsLines = new WeakMap<
  DatabaseSync,
  Map<string, { mark: string; lines: ReadonlySet<string> }>
>()
const MAX_NOTES_SEEN = 2000

/**
 * The lines, by `hashOfFact`, that an agent put into this note: as `isPersonsLine`, for all of them at once. Every turn asks, so what
 * was found stays until there is another version.
 */
export function linesOfAgents(sqlite: DatabaseSync, path: string): ReadonlySet<string> {
  const { n, id, thinned } = sqlite
    .prepare(
      'SELECT COUNT(*) AS n, MAX(id) AS id, SUM(thinned) AS thinned FROM memory_versions WHERE path = ?',
    )
    .get(path)!
  const mark = `${n} ${id} ${thinned}`
  const seen = agentsLines.get(sqlite) ?? new Map<string, { mark: string; lines: Set<string> }>()
  agentsLines.set(sqlite, seen)
  const known = seen.get(path)
  if (known?.mark === mark) return known.lines
  /** Of the version before: whether an agent brought it. */
  let before = new Map<string, boolean>()
  for (const { text, author, thinned: isFirst } of versionsOf(sqlite, path)) {
    const by = authorFromColumn(author)
    const byAgent = isFirst !== 1 && by !== null && typeof by !== 'string'
    before = new Map(
      factsOf(text).map((fact) => {
        const hash = hashOfFact(fact)
        return [hash, before.get(hash) ?? byAgent]
      }),
    )
  }
  const lines = new Set([...before].flatMap(([hash, byAgent]) => (byAgent ? [hash] : [])))
  if (seen.size >= MAX_NOTES_SEEN) seen.clear()
  seen.set(path, { mark, lines })
  return lines
}

/** A version's id in the form the page has for one of Git. */
const shownId = (id: number): string => id.toString(16).padStart(8, '0')

/** Newest first, each with what it changed. A version that a fact was taken out of may say what the one before says: left out. */
export function historyOf(
  sqlite: DatabaseSync,
  path: string,
  /** Those that another list has already. */
  isKnown: (version: MemoryVersion) => boolean = () => false,
): KnowledgeCommit[] {
  let before: string | null = null
  const items: KnowledgeCommit[] = []
  for (const version of versionsOf(sqlite, path)) {
    const { id, at, author, hash, text, thinned } = version
    const commit = shownId(id)
    if (hash === GONE)
      items.push({ commit, at, author: 'outside', message: 'The file was taken away' })
    else if (text !== before) {
      const message =
        before === null && thinned === 1
          ? 'The oldest version that is kept'
          : changeWords(before, text)
      if (!isKnown(version))
        items.push({ commit, at, author: authorFromColumn(author) ?? 'outside', message })
      before = text
    }
  }
  return items.reverse()
}

export function versionText(sqlite: DatabaseSync, path: string, commit: string): string | null {
  const found = versionsOf(sqlite, path).find(({ id }) => shownId(id) === commit)
  return found && found.hash !== GONE ? found.text : null
}

export interface FactOrigin {
  at: string
  author: KnowledgeAuthor
  /** The chat it was learned in. */
  roomId: string | null
}

/** How each line that the newest version says got there, the last time that it did; by `hashOfFact`. */
export function originsOf(sqlite: DatabaseSync, path: string): Map<string, FactOrigin> {
  const chat = sqlite.prepare('SELECT room_id FROM message_runs WHERE run_id = ?')
  const origins = new Map<string, FactOrigin>()
  for (const { at, author, run_id: run, text } of versionsOf(sqlite, path)) {
    const says = new Set(factsOf(text).map(hashOfFact))
    for (const hash of [...origins.keys()]) if (!says.has(hash)) origins.delete(hash)
    const fresh = [...says].filter((hash) => !origins.has(hash))
    if (fresh.length === 0) continue
    const row = run === null ? undefined : chat.get(run)
    const roomId = row === undefined ? null : z.string().parse(row['room_id'])
    for (const hash of fresh)
      origins.set(hash, { at, author: authorFromColumn(author) ?? 'outside', roomId })
  }
  return origins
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
