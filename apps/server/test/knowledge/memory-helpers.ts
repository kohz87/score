import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { KnowledgeAuthor } from '@score/contract'
import type { ScoreDb } from '../../src/db/index.ts'
import { claimFolder } from '../../src/knowledge/memory/places.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { makeVault, type Harness } from './helpers.ts'

// A vault with the folders of two agents in it.

export const WORK = 'About its work'
export const PERSON = 'About you'

export async function memoryWorld(files: Record<string, string> = {}): Promise<Harness> {
  const h = await makeVault({ files })
  h.db.tx((sqlite) => {
    for (const id of ['builder', 'reviewer']) claimFolder(sqlite, h.vault.vault, id)
  })
  return h
}

/** Agents of before this Score, as the migration notes them: whether each is gone. */
export function oldAgents(db: ScoreDb, agents: Record<string, boolean>): void {
  const insert = db.sqlite.prepare('INSERT INTO memory_old_agents (agent_id, gone) VALUES (?, ?)')
  for (const [id, gone] of Object.entries(agents)) insert.run(id, gone ? 1 : 0)
}

/** Another start of Score on the same folder and database. */
export async function reopen(h: Harness): Promise<void> {
  await h.vault.close()
  h.vault = new KnowledgeVault({
    ...{
      watch: false,
      vault: h.vaultDir,
      db: h.db,
      stateDir: path.join(h.dir, 'home', 'knowledge'),
      now: (h.vault as unknown as { now(): number }).now,
    },
    emit: (change) => void h.events.push(change),
  })
  await h.vault.start()
}

export const lookAt = (h: { db: ScoreDb; vault: KnowledgeVault }, agentId = 'builder') =>
  h.db.read((sqlite) => h.vault.memoryOf(sqlite, agentId))

export const tell = (
  h: { vault: KnowledgeVault },
  text: string,
  note = WORK,
  agentId = 'builder',
  author: KnowledgeAuthor = 'you',
) => h.vault.remember({ agentId, text, note, author })

/** Every object Git has, also those no commit names any more. */
export function gitHolds(root: string, text: string): boolean {
  const out = execFileSync(
    'git',
    ['-C', root, 'cat-file', '--batch-all-objects', '--batch', '--unordered'],
    { maxBuffer: 1 << 28 },
  )
  return out.includes(Buffer.from(text))
}

/** Every file under a folder that holds the text, Git's packed ones aside: they are asked with `gitHolds`. */
export function filesWith(root: string, text: string): string[] {
  const wanted = Buffer.from(text)
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => fs.readFileSync(file).includes(wanted))
}
