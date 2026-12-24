import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// Facts on their way into an agent's folder in Knowledge (RT.U2-13): the only SQL on `score_memory`. An older Score kept them here;
// now a row is only what a write of the database left for the vault, and it goes when its file is there.

const RowSchema = z.object({
  id: z.string(),
  agent_id: z.string(),
  text: z.string(),
  written_by: z.enum(['agent', 'person']),
  run_id: z.string().nullable(),
  created_at: z.string(),
})
export type MemoryRow = z.infer<typeof RowSchema>

/** The text as it is stored and shown: SQLite can't keep half a character, and counts only up to a NUL. */
export const noteText = (text: string): string =>
  text
    .toWellFormed()
    .replace(/[^\P{Cc}\n\r\t]/gu, '')
    .trim()

/** Call it inside a transaction, with a text the caller has checked. */
export function addRow(
  sqlite: DatabaseSync,
  fact: { agentId: string; about: 'work' | 'person'; text: string },
  now: string,
): string {
  const id = `${fact.about === 'work' ? 'm' : 'u'}-${randomBytes(6).toString('hex')}`
  sqlite
    .prepare(
      `INSERT INTO score_memory (id, agent_id, text, written_by, created_at) VALUES (?, ?, ?, 'person', ?)`,
    )
    .run(id, fact.agentId, noteText(fact.text), now)
  return id
}

const LIVE = 'FROM score_memory WHERE removed_at IS NULL'

/** Oldest first. */
export const rowsOf = (sqlite: DatabaseSync, agentId: string): MemoryRow[] =>
  sqlite
    .prepare(`SELECT * ${LIVE} AND agent_id = ? ORDER BY created_at, rowid`)
    .all(agentId)
    .map((row) => RowSchema.parse(row))

export const agentsWithRows = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare(`SELECT DISTINCT agent_id ${LIVE} ORDER BY agent_id`)
    .all()
    .map((row) => z.object({ agent_id: z.string() }).parse(row).agent_id)

export function deleteRows(sqlite: DatabaseSync, rows: readonly MemoryRow[]): void {
  const remove = sqlite.prepare('DELETE FROM score_memory WHERE id = ?')
  for (const { id } of rows) remove.run(id)
}

/** For an agent that is removed before its rows were moved: nobody who gets its id later may have them. */
export function deleteRowsOf(sqlite: DatabaseSync, agentId: string): void {
  sqlite.prepare('DELETE FROM score_memory WHERE agent_id = ?').run(agentId)
}
