import { existsSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isRemovedAgent, ownAgentIds } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'

// Where what agents remember is kept (RT.U2-13): `Memory/<agent>/`, and whose folder that is. The only SQL on `memory_folders`.

/** One spelling for the names a file system may take for the same file. */
export const foldPath = (rel: string): string => rel.normalize('NFC').toLowerCase()

export const MEMORY = 'Memory'
export const SUMMARIES = 'Chat summaries'
/** The two notes `remember` writes to when the agent names none. */
export const ABOUT = { work: 'About its work', person: 'About you' } as const

/** Whatever its capitals: a file system may take `memory` for the same folder. */
export const isMemory = (rel: string): boolean => foldPath(rel).split('/')[0] === foldPath(MEMORY)

/** The agent's part of a path in Memory, in one spelling; null outside of Memory and for what lies in it directly. */
export function folderFoldOf(rel: string): string | null {
  const [top, folder, ...rest] = foldPath(rel).split('/')
  return top === foldPath(MEMORY) && folder && rest.length > 0 ? folder : null
}

/** What a tool and the page call a note: its place in the agent's folder, without `.md`. */
export const nameInFolder = (rel: string): string =>
  rel.split('/').slice(2).join('/').replace(/\.md$/i, '')

export const noSuchAgent = () => new HttpError(404, 'not_found', 'Couldn’t find that agent.')

const NameRow = z.object({ name: z.string() })
const OwnerRow = z.object({ agent_id: z.string() })

/** The folder this agent has now, as a path; null for none. */
export function folderOfAgent(sqlite: DatabaseSync, agentId: string): string | null {
  const row = sqlite
    .prepare('SELECT name FROM memory_folders WHERE agent_id = ? AND left_at IS NULL')
    .get(agentId)
  return row === undefined ? null : `${MEMORY}/${NameRow.parse(row).name}`
}

/** Who reads this note beside the person; null: nobody. */
export function readerOf(sqlite: DatabaseSync, rel: string): string | null {
  const fold = folderFoldOf(rel)
  if (fold === null) return null
  const row = sqlite
    .prepare('SELECT agent_id FROM memory_folders WHERE fold = ? AND left_at IS NULL')
    .get(fold)
  return row === undefined ? null : OwnerRow.parse(row).agent_id
}

/** A folder's name for an id: what no file system or link would take for something else. */
const nameFor = (agentId: string): string => {
  const clean = agentId
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, '-')
    .replace(/^\.+/, '')
    .trim()
  return clean.slice(0, 80) || 'agent'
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
  const used = sqlite.prepare('SELECT 1 FROM memory_folders WHERE fold = ?')
  const base = nameFor(agentId)
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base} ${n}`
    if (used.get(foldPath(name)) || existsSync(path.join(root, MEMORY, name))) continue
    sqlite
      .prepare('INSERT INTO memory_folders (fold, name, agent_id) VALUES (?, ?, ?)')
      .run(foldPath(name), name, agentId)
    return `${MEMORY}/${name}`
  }
}

/** The agent is removed from the team: the person keeps the folder, and nobody who gets its id later reads it. */
export function leaveFolder(sqlite: DatabaseSync, agentId: string, now: string): void {
  sqlite
    .prepare('UPDATE memory_folders SET left_at = ? WHERE agent_id = ? AND left_at IS NULL')
    .run(now, agentId)
  sqlite.prepare('DELETE FROM memory_suggestions WHERE agent_id = ?').run(agentId)
}

/** Agents that joined since: each has its folder before it writes there, so the person can too. */
export function claimMissing(sqlite: DatabaseSync, root: string): void {
  for (const id of ownAgentIds(sqlite)) claimFolder(sqlite, root, id)
}

const FolderRows = z.array(z.object({ name: z.string(), agent_id: z.string(), left: z.number() }))

export const allFolders = (
  sqlite: DatabaseSync,
): { path: string; agentId: string; left: boolean }[] =>
  FolderRows.parse(
    sqlite
      .prepare(
        'SELECT name, agent_id, left_at IS NOT NULL AS left FROM memory_folders ORDER BY name',
      )
      .all(),
  ).map(({ name, agent_id, left }) => ({
    path: `${MEMORY}/${name}`,
    agentId: agent_id,
    left: left === 1,
  }))

export const fixedFolder = () =>
  new HttpError(
    409,
    'memory_folder',
    'Score keeps this folder for what agents remember. It can’t be changed.',
  )

/** For everything that makes, moves or removes folders, and for files that aren't notes. */
export function assertNoMemory(...paths: string[]): void {
  if (paths.some(isMemory)) throw fixedFolder()
}
