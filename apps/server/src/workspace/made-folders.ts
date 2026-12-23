import { lstat } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'

// Which folders Score made, and for whom (RT.U1-22): what proves that "Make a folder" may give one back to its agent.

/** What tells this folder from another one that was made later under the same name. Null: the disk doesn't say. */
async function birthOf(folder: string): Promise<{ inode: string; bornNs: string } | null> {
  const found = await lstat(folder, { bigint: true }).catch(() => null)
  if (!found?.isDirectory() || found.birthtimeNs <= 0n) return null
  return { inode: String(found.ino), bornNs: String(found.birthtimeNs) }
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
    .prepare('SELECT folder, inode, born_ns FROM agent_folders WHERE agent_id = ?')
    .get(agentId) as { folder: string; inode: string; born_ns: string } | undefined
  if (!row || isUsedByAnother(db.sqlite, agentId, row.folder)) return null
  const birth = await birthOf(row.folder)
  return birth?.inode === row.inode && birth.bornNs === row.born_ns ? row.folder : null
}
