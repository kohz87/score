import { lstat, readdir } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'

// Which folders Score made, and for whom (RT.U1-22): what proves that "Make a folder" may give one back to its agent.

/** What tells this folder from another one that was made later under the same name. Null: the disk doesn't say. */
async function birthOf(folder: string): Promise<{ inode: string; bornNs: string } | null> {
  const found = await lstat(folder, { bigint: true }).catch(() => null)
  if (!found?.isDirectory() || found.birthtimeNs <= 0n) return null
  return { inode: String(found.ino), bornNs: String(found.birthtimeNs) }
}

/** In place of the inode while the folder is about to be made: `born_ns` is then the time of the plan. */
const PLANNED = ''
/** A disk's clock may be this much behind. */
const CLOCK_NS = 100_000_000n

/**
 * Right before Score makes it: if the server stops before `noteMadeFolder`, the folder is still known to be the agent's
 * (RT.U1-24g).
 */
export function planMadeFolder(db: ScoreDb, agentId: string, folder: string, now: string): void {
  const since = BigInt(Date.now()) * 1_000_000n - CLOCK_NS
  db.tx((sqlite) => {
    sqlite.prepare('DELETE FROM agent_folders WHERE agent_id = ?').run(agentId)
    sqlite
      .prepare(
        'INSERT INTO agent_folders (agent_id, folder, inode, born_ns, made_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(agentId, folder, PLANNED, String(since), now)
  })
}

/** After it couldn't be made: whatever comes to stand there later is somebody else's. */
export function dropPlannedFolder(db: ScoreDb, agentId: string): void {
  db.tx((sqlite) =>
    sqlite
      .prepare('DELETE FROM agent_folders WHERE agent_id = ? AND inode = ?')
      .run(agentId, PLANNED),
  )
}

/** Whether this is what the plan would have left: made since then, for its owner alone, this user's, with nothing in it. */
async function isAsPlanned(folder: string, since: string): Promise<boolean> {
  const found = await lstat(folder, { bigint: true }).catch(() => null)
  return (
    found?.isDirectory() === true &&
    found.birthtimeNs >= BigInt(since) &&
    (found.mode & 0o777n) === 0o700n &&
    (process.getuid === undefined || found.uid === BigInt(process.getuid())) &&
    (await readdir(folder).catch(() => null))?.length === 0
  )
}

/** Right after Score made it. An agent has one such folder: the last. */
export async function noteMadeFolder(
  db: ScoreDb,
  agentId: string,
  folder: string,
  now: string,
): Promise<void> {
  const birth = await birthOf(folder)
  db.tx((sqlite) => {
    sqlite.prepare('DELETE FROM agent_folders WHERE agent_id = ?').run(agentId)
    if (birth)
      sqlite
        .prepare(
          'INSERT INTO agent_folders (agent_id, folder, inode, born_ns, made_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(agentId, folder, birth.inode, birth.bornNs, now)
  })
}

const isUsedByAnother = (sqlite: DatabaseSync, agentId: string, folder: string) =>
  sqlite
    .prepare('SELECT 1 FROM agent_profiles WHERE workspace = ? AND id <> ?')
    .get(folder, agentId) !== undefined

/** The folder Score made for this agent, when it is still that very one and no other Score agent works in it; else null. */
export async function madeFolderOf(db: ScoreDb, agentId: string): Promise<string | null> {
  const row = db.sqlite
    .prepare('SELECT folder, inode, born_ns, made_at FROM agent_folders WHERE agent_id = ?')
    .get(agentId) as { folder: string; inode: string; born_ns: string; made_at: string } | undefined
  if (!row || isUsedByAnother(db.sqlite, agentId, row.folder)) return null
  if (row.inode === PLANNED) {
    if (!(await isAsPlanned(row.folder, row.born_ns))) return null
    await noteMadeFolder(db, agentId, row.folder, row.made_at)
    return row.folder
  }
  const birth = await birthOf(row.folder)
  return birth?.inode === row.inode && birth.bornNs === row.born_ns ? row.folder : null
}

/** Right after Score made a folder for a coding agent or a room, whoever works in it later (decision 258). */
export async function noteNewFolder(db: ScoreDb, folder: string, now: string): Promise<void> {
  const birth = await birthOf(folder)
  if (birth)
    db.tx((sqlite) =>
      sqlite
        .prepare(
          'INSERT OR REPLACE INTO made_folders (folder, inode, born_ns, made_at) VALUES (?, ?, ?, ?)',
        )
        .run(folder, birth.inode, birth.bornNs, now),
    )
}

/** Whether Score made this folder: only when it is still the very one that was written down. */
export async function isMadeByScore(db: ScoreDb, folder: string): Promise<boolean> {
  const birth = await birthOf(folder)
  if (birth === null) return false
  const known = db.read((sqlite) =>
    sqlite
      .prepare(
        `SELECT 1 FROM made_folders WHERE folder = ?1 AND inode = ?2 AND born_ns = ?3
         UNION ALL SELECT 1 FROM agent_folders WHERE folder = ?1 AND inode = ?2 AND born_ns = ?3`,
      )
      .get(folder, birth.inode, birth.bornNs),
  )
  return known !== undefined
}
