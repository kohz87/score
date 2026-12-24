import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isRemovedAgent, ownAgentIds } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { holdsOnlySummaries } from './old-folder.ts'

// Where what agents remember is kept (RT.U2-13): `Memory/<agent>/`, and whose folder that is. Only a folder that Score gave to an
// agent is memory; any other one in `Memory` is the person's own. The only SQL on `memory_folders` and `memory_old_agents`.

/** One spelling for the names a file system may take for the same file. */
export const foldPath = (rel: string): string => rel.normalize('NFC').toLowerCase()

export const MEMORY = 'Memory'
export const SUMMARIES = 'Chat summaries'
/** The two notes `remember` writes to when the agent names none. */
export const ABOUT = { work: 'About its work', person: 'About you' } as const

export interface MemoryFolders {
  /** Whether this is the folder of an agent, one that is gone too, or lies in it. */
  has(rel: string): boolean
  /** Who reads what is there beside the person; null for nobody. */
  readerOf(rel: string): string | null
}

/** The second part of a path in `Memory`, in one spelling. */
const nameOf = (rel: string): string | null => {
  const [top, name] = foldPath(rel).split('/')
  return top === foldPath(MEMORY) && name ? name : null
}

/** Whether it lies in `Memory` at all, also where no agent has a folder yet. */
export const isUnderMemory = (rel: string): boolean => nameOf(rel) !== null

/** What a tool and the page call a note: its place in the agent's folder, without `.md`. */
export const nameInFolder = (rel: string): string =>
  rel.split('/').slice(2).join('/').replace(/\.md$/i, '')

/**
 * Whether the folder of Knowledge is gone or empty although there were notes in it: its disk isn't connected. Then nothing is
 * read as deleted, and nothing is written there. A file that the person puts into it says that it is meant.
 */
export function isAway(sqlite: DatabaseSync, root: string): boolean {
  try {
    if (readdirSync(root).length > 0) return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const had = 'SELECT 1 FROM knowledge_notes UNION ALL SELECT 1 FROM knowledge_documents LIMIT 1'
  return sqlite.prepare(had).get() !== undefined
}

export const unreachable = () =>
  new HttpError(
    503,
    'memory_away',
    'The folder of Knowledge can’t be reached, so nothing was noted.',
  )

export const noSuchAgent = () => new HttpError(404, 'not_found', 'Couldn’t find that agent.')

const FolderRow = z.object({ name: z.string(), agent_id: z.string(), left: z.number() })

const rowAt = (sqlite: DatabaseSync, rel: string) => {
  const name = nameOf(rel)
  if (name === null) return null
  const row = sqlite
    .prepare(
      'SELECT name, agent_id, left_at IS NOT NULL AS left FROM memory_folders WHERE fold = ?',
    )
    .get(name)
  return row === undefined ? null : FolderRow.parse(row)
}

export const isMemory = (sqlite: DatabaseSync, rel: string): boolean => rowAt(sqlite, rel) !== null

export function readerOf(sqlite: DatabaseSync, rel: string): string | null {
  const row = rowAt(sqlite, rel)
  return row && row.left === 0 ? row.agent_id : null
}

/** All folders at once, for who asks about many paths. */
export function memoryFolders(sqlite: DatabaseSync): MemoryFolders {
  const readers = new Map(
    allFolders(sqlite).map(({ path: rel, agentId, left }) => [nameOf(rel), left ? null : agentId]),
  )
  return {
    has: (rel) => {
      const name = nameOf(rel)
      return name !== null && readers.has(name)
    },
    readerOf: (rel) => readers.get(nameOf(rel)) ?? null,
  }
}

/** The folder this agent has now, as a path; null for none. */
export function folderOfAgent(sqlite: DatabaseSync, agentId: string): string | null {
  const row = sqlite
    .prepare(
      'SELECT name, agent_id, 0 AS left FROM memory_folders WHERE agent_id = ? AND left_at IS NULL',
    )
    .get(agentId)
  return row === undefined ? null : `${MEMORY}/${FolderRow.parse(row).name}`
}

/** A folder's name for an id: what no file system or link would take for something else. */
const nameFor = (agentId: string): string => {
  const clean = agentId
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, '-')
    .replace(/^\.+/, '')
    .trim()
  return clean.slice(0, 80) || 'agent'
}

const giveFolder = (sqlite: DatabaseSync, name: string, agentId: string, leftAt: string | null) =>
  sqlite
    .prepare('INSERT INTO memory_folders (fold, name, agent_id, left_at) VALUES (?, ?, ?, ?)')
    .run(foldPath(name), name, agentId, leftAt)

const isUsed = (sqlite: DatabaseSync, name: string): boolean =>
  sqlite.prepare('SELECT 1 FROM memory_folders WHERE fold = ?').get(foldPath(name)) !== undefined

/**
 * Once for each agent of before: `Memory/<id>` is its folder when nothing is in it but summaries that Score wrote for it. With
 * anything else in it the folder is the person's, and stays as it is. Nothing on the disk changes.
 */
function takeOldFolder(sqlite: DatabaseSync, root: string, agentId: string, now: string): void {
  const row = sqlite.prepare('SELECT gone FROM memory_old_agents WHERE agent_id = ?').get(agentId)
  if (row === undefined) return
  sqlite.prepare('DELETE FROM memory_old_agents WHERE agent_id = ?').run(agentId)
  const name = nameFor(agentId)
  const abs = path.join(root, MEMORY, name)
  if (name !== agentId || isUsed(sqlite, name) || !existsSync(abs)) return
  if (!holdsOnlySummaries(abs, agentId)) return
  const gone = row['gone'] === 1 || isRemovedAgent(sqlite, agentId)
  giveFolder(sqlite, name, agentId, gone ? now : null)
}

/** At the start, before anybody asks whose a folder is: the ones of agents that are gone first, so no later one gets them. */
export function takeOldFolders(sqlite: DatabaseSync, root: string, now: string): void {
  const rows = sqlite
    .prepare('SELECT agent_id, gone FROM memory_old_agents ORDER BY gone DESC, agent_id')
    .all()
  for (const { agent_id: id, gone } of rows) {
    takeOldFolder(sqlite, root, String(id), now)
    if (gone === 0 && !isRemovedAgent(sqlite, String(id))) claimFolder(sqlite, root, String(id))
  }
}

/**
 * The agent's folder, given to it now if it has none. A name that was ever used, by an agent that is gone or by a folder
 * that is just there, goes to nobody else (R4-5c). In the caller's transaction.
 */
export function claimFolder(sqlite: DatabaseSync, root: string, agentId: string): string {
  const own = folderOfAgent(sqlite, agentId)
  if (own !== null) return own
  // A write that began before the agent was removed gives it no second one.
  if (isRemovedAgent(sqlite, agentId)) throw noSuchAgent()
  // A folder that is on the disk must be seen, or its name would be given away.
  if (isAway(sqlite, root)) throw unreachable()
  const base = nameFor(agentId)
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base} ${n}`
    if (isUsed(sqlite, name) || existsSync(path.join(root, MEMORY, name))) continue
    giveFolder(sqlite, name, agentId, null)
    return `${MEMORY}/${name}`
  }
}

/** The agent is removed from the team: the person keeps the folder, and nobody who gets its id later reads it. */
export function leaveFolder(sqlite: DatabaseSync, agentId: string, now: string): void {
  sqlite
    .prepare('UPDATE memory_folders SET left_at = ? WHERE agent_id = ? AND left_at IS NULL')
    .run(now, agentId)
  // While Knowledge is off nobody has looked at its old folder yet.
  sqlite.prepare('UPDATE memory_old_agents SET gone = 1 WHERE agent_id = ?').run(agentId)
  sqlite.prepare('DELETE FROM memory_suggestions WHERE agent_id = ?').run(agentId)
}

/** Agents that joined since: each has its folder before it writes there, so the person can too. */
export function claimMissing(sqlite: DatabaseSync, root: string): void {
  if (isAway(sqlite, root)) return
  for (const id of ownAgentIds(sqlite)) claimFolder(sqlite, root, id)
}

export const allFolders = (
  sqlite: DatabaseSync,
): { path: string; agentId: string; left: boolean }[] =>
  sqlite
    .prepare('SELECT name, agent_id, left_at IS NOT NULL AS left FROM memory_folders ORDER BY name')
    .all()
    .map((row) => {
      const { name, agent_id: agentId, left } = FolderRow.parse(row)
      return { path: `${MEMORY}/${name}`, agentId, left: left === 1 }
    })

export const fixedFolder = () =>
  new HttpError(
    409,
    'memory_folder',
    'Score keeps this folder for what agents remember. It can’t be changed.',
  )

/** For everything that makes, moves or removes folders, and for files that aren't notes. `Memory` itself holds the agents' ones. */
export function assertNoMemory(sqlite: DatabaseSync, ...paths: string[]): void {
  if (paths.some((rel) => foldPath(rel) === foldPath(MEMORY) || isMemory(sqlite, rel)))
    throw fixedFolder()
}
