import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeAccess } from '@score/contract'
import { KnowledgeAccessSchema } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { foldPath, isMemory, memoryFolders, type MemoryFolders } from './memory/places.ts'

// What agents may do with one note or file (contract §12). Kept in Score's own database, never in the note: an agent that
// may edit a note could otherwise give itself more. The page, the tools and every reader who isn't a person ask here.

const RowSchema = z.object({ path: z.string(), fold: z.string(), access: KnowledgeAccessSchema })

/** The right to a path, as it was when asked for. */
export type AccessOf = (rel: string) => KnowledgeAccess

export interface Rights {
  of: AccessOf
  /** Every path agents may not see, also of a note that was deleted: other notes may still name it. */
  hidden: readonly string[]
  /** The folders of agents, for links to notes that are gone. */
  memory: MemoryFolders
}

/** Settings' switch: whether agents have Knowledge at all. */
export function readAgentAccess(sqlite: DatabaseSync): boolean {
  const row = sqlite.prepare('SELECT agent_access FROM knowledge_settings WHERE id = 1').get()
  return z.object({ agent_access: z.number() }).parse(row).agent_access === 1
}

const STRICTNESS: Record<KnowledgeAccess, number> = { edit: 0, read: 1, none: 2 }

const PathRows = z.array(z.object({ path: z.string() }))

/** The notes and files of agents' folders that the index knows. */
const memoryPaths = (sqlite: DatabaseSync, memory: MemoryFolders): string[] =>
  PathRows.parse(
    sqlite
      .prepare(
        `SELECT path FROM knowledge_notes WHERE path LIKE 'memory/%'
         UNION ALL SELECT path FROM knowledge_documents WHERE path LIKE 'memory/%'`,
      )
      .all(),
  ).flatMap((row) => (memory.has(row.path) ? [row.path] : []))

/**
 * `agentId`: who asks. What agents remember is for the person and that one agent (RT.U2-13), whatever was chosen: it may read
 * its own folder, and writes there only with the tools of memory. Without an id nothing of Memory is seen.
 */
export function readRights(sqlite: DatabaseSync, agentId?: string): Rights {
  const own = new Map<string, KnowledgeAccess>()
  const folded = new Map<string, KnowledgeAccess>()
  for (const row of sqlite.prepare('SELECT path, fold, access FROM knowledge_rights').all()) {
    const { path: rel, fold, access } = RowSchema.parse(row)
    own.set(rel, access)
    const other = folded.get(fold)
    if (!other || STRICTNESS[access] > STRICTNESS[other]) folded.set(fold, access)
  }
  const memory = memoryFolders(sqlite)
  const isMine = (rel: string) => agentId !== undefined && memory.readerOf(rel) === agentId
  const inMemory = (rel: string) => (isMine(rel) ? 'read' : 'none')
  return {
    memory,
    of: (rel) =>
      (memory.has(rel) ? inMemory(rel) : undefined) ??
      own.get(rel) ??
      folded.get(foldPath(rel)) ??
      'edit',
    hidden: [
      ...[...own].flatMap(([rel, access]) => (access === 'none' && !memory.has(rel) ? [rel] : [])),
      ...memoryPaths(sqlite, memory).filter((rel) => !isMine(rel)),
    ],
  }
}

export function setRight(sqlite: DatabaseSync, rel: string, access: KnowledgeAccess): void {
  sqlite
    .prepare(
      `INSERT INTO knowledge_rights (path, fold, access) VALUES (?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET access = excluded.access`,
    )
    .run(rel, foldPath(rel), access)
}

/** The right somebody chose. `edit` needs a row only beside a stricter one for the same name in other capitals. */
export function chooseRight(sqlite: DatabaseSync, rel: string, access: KnowledgeAccess): void {
  clearRight(sqlite, rel)
  if (readRights(sqlite).of(rel) !== access) setRight(sqlite, rel, access)
}

export function clearRight(sqlite: DatabaseSync, rel: string): void {
  sqlite.prepare('DELETE FROM knowledge_rights WHERE path = ?').run(rel)
}

export const stricter = (one: KnowledgeAccess, other: KnowledgeAccess): KnowledgeAccess =>
  STRICTNESS[one] > STRICTNESS[other] ? one : other

/** The row of this very place, for `putRight`; null: it has none. */
export function ownRight(sqlite: DatabaseSync, rel: string): KnowledgeAccess | null {
  const row = sqlite.prepare('SELECT access FROM knowledge_rights WHERE path = ?').get(rel)
  return row === undefined ? null : KnowledgeAccessSchema.parse(row['access'])
}
export function putRight(sqlite: DatabaseSync, rel: string, access: KnowledgeAccess | null): void {
  if (access === null) clearRight(sqlite, rel)
  else setRight(sqlite, rel, access)
}

/**
 * Another file comes to this place, with this right. **Hidden wins over open:** a place that agents may not see stays so whoever
 * comes there, for its older texts can come back; only a person opens it, on the web.
 */
function takePlace(sqlite: DatabaseSync, rel: string, access: KnowledgeAccess): void {
  // An agent's folder has its own rule, and no right stands there.
  if (isMemory(sqlite, rel)) clearRight(sqlite, rel)
  else if (readRights(sqlite).of(rel) === 'none') setRight(sqlite, rel, 'none')
  else putRight(sqlite, rel, access === 'edit' ? null : access)
}

const BeforeRow = z.object({ access: KnowledgeAccessSchema, until: z.string() })
const beforeAt = (sqlite: DatabaseSync, fold: string) =>
  z
    .array(BeforeRow)
    .parse(
      sqlite
        .prepare('SELECT access, until FROM knowledge_rights_before WHERE fold = ? ORDER BY access')
        .all(fold),
    )

/** Changes the right of a place **before** a file gets there. The answer undoes it to the letter, for when none did. */
function changeFirst(db: ScoreDb, rel: string, change: (sqlite: DatabaseSync) => void) {
  return db.tx((sqlite) => {
    const [own, before, fold] = [ownRight(sqlite, rel), beforeAt(sqlite, foldPath(rel)), foldPath(rel)] // prettier-ignore
    change(sqlite)
    return () =>
      db.tx((again) => {
        putRight(again, rel, own)
        again.prepare('DELETE FROM knowledge_rights_before WHERE fold = ?').run(fold)
        for (const { access, until } of before)
          again.prepare('INSERT INTO knowledge_rights_before VALUES (?, ?, ?)').run(fold, access, until) // prettier-ignore
      })
  })
}

/** Before a new file is written. */
export const rightForNew = (db: ScoreDb, rel: string, access: KnowledgeAccess = 'edit') =>
  changeFirst(db, rel, (sqlite) => takePlace(sqlite, rel, access))

/** Before an older text comes back to the note at this place, or to the empty place: never more open than now. */
export const rightForOld = (db: ScoreDb, rel: string, access: KnowledgeAccess) =>
  changeFirst(db, rel, (sqlite) => {
    const now = readRights(sqlite).of(rel)
    if (stricter(access, now) !== now) setRight(sqlite, rel, access)
  })

/**
 * Before a file is moved: its right is at the new place already when the file gets there. The old place keeps it too,
 * so whatever happens in between nobody sees more than before.
 */
export const copyRight = (db: ScoreDb, from: string, to: string) =>
  changeFirst(db, to, (sqlite) => takePlace(sqlite, to, readRights(sqlite).of(from)))

/**
 * The strictest right that any of these places has, or had at `since` or later, as far as it is written down. `since` null: ever.
 * `isSure`: all of that time is written down (since migration 0163), so nothing stricter can have been.
 */
export function knownSince(
  sqlite: DatabaseSync,
  places: readonly string[],
  since: string | null,
): { access: KnowledgeAccess; isSure: boolean } {
  const rights = readRights(sqlite)
  const rows = (fold: string) =>
    beforeAt(sqlite, fold).flatMap(({ access, until }) =>
      since === null || until >= since ? [access] : [],
    )
  const access = places
    .flatMap((place) => [rights.of(place), ...rows(foldPath(place))])
    .reduce(stricter, 'edit')
  return { access, isSure: since !== null && rows('').length === 0 }
}

/** A place without its file. One agents may not see keeps that: links in other notes may still say the old name. */
function giveUp(sqlite: DatabaseSync, rel: string, access: KnowledgeAccess): void {
  if (access !== 'none') clearRight(sqlite, rel)
}

/** After the move (or after a stop in the middle of one). */
export function finishRight(sqlite: DatabaseSync, from: string, to: string): void {
  const access = ownRight(sqlite, from)
  if (access === null) return
  // Hidden is what `copyRight` left there, of either of the two; in an agent's folder no right stands.
  if (readRights(sqlite).of(to) !== 'none') setRight(sqlite, to, access)
  giveUp(sqlite, from, access)
}

/**
 * Files that somebody renamed or moved outside Score take their right along: a file that is gone and a new one with the
 * same content or the same name are one. With several of them each takes it, so none shows what was hidden.
 */
export class CarriedRights {
  private readonly rights: { rel: string; hash: string; access: KnowledgeAccess; taken: boolean }[]

  /** `gone`: files the index had, whose place is empty now. */
  constructor(sqlite: DatabaseSync, gone: readonly { path: string; hash: string }[]) {
    const own = sqlite.prepare('SELECT path, fold, access FROM knowledge_rights WHERE path = ?')
    this.rights = gone.flatMap(({ path: rel, hash }) => {
      // One that leaves Memory by another hand than Score's: nobody said that agents may see it.
      if (isMemory(sqlite, rel)) return [{ rel, hash, access: 'none' as const, taken: false }]
      const row = own.get(rel)
      return row === undefined
        ? []
        : [{ rel, hash, access: RowSchema.parse(row).access, taken: false }]
    })
  }

  /** Before a file the index doesn't know yet is indexed. */
  give(sqlite: DatabaseSync, rel: string, hash: string): void {
    for (const right of this.rights) {
      if (right.hash !== hash && path.posix.basename(right.rel) !== path.posix.basename(rel))
        continue
      if (STRICTNESS[right.access] > STRICTNESS[readRights(sqlite).of(rel)])
        setRight(sqlite, rel, right.access)
      right.taken = true
    }
  }

  /** The old places give theirs up, once all new files are there. A file that is simply gone keeps its right. */
  finish(sqlite: DatabaseSync): void {
    for (const right of this.rights) if (right.taken) giveUp(sqlite, right.rel, right.access)
  }
}
