import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'

// What an agent wants to remember, or to forget, after it read the web (R3-13h). The words may be those of a page, so they wait
// here for the person. No prompt reads this table. The only SQL on `memory_suggestions`.

export const MAX_SUGGESTIONS = 60

const RowSchema = z.object({
  id: z.string(),
  agent_id: z.string(),
  kind: z.enum(['add', 'forget', 'summary']),
  note: z.string(),
  text: z.string(),
  frontmatter: z.string(),
  run_id: z.string().nullable(),
  at: z.string(),
})
export type MemorySuggestion = z.infer<typeof RowSchema>

export type NewSuggestion = Pick<MemorySuggestion, 'agent_id' | 'kind' | 'note' | 'text'> & {
  frontmatter?: Record<string, unknown>
  runId: string | null
}

/** False when too many wait already. The same words twice are one. */
export function suggest(sqlite: DatabaseSync, ask: NewSuggestion, now: string): boolean {
  const waiting = suggestionsOf(sqlite, ask.agent_id)
  const same = (one: MemorySuggestion) =>
    one.kind === ask.kind && one.note === ask.note && one.text === ask.text
  if (waiting.some(same)) return true
  if (waiting.length >= MAX_SUGGESTIONS) return false
  sqlite
    .prepare(
      `INSERT INTO memory_suggestions (id, agent_id, kind, note, text, frontmatter, run_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...([randomBytes(8).toString('hex'), ask.agent_id, ask.kind, ask.note, ask.text] as const),
      ...([JSON.stringify(ask.frontmatter ?? {}), ask.runId, now] as const),
    )
  return true
}

/** Oldest first. */
export const suggestionsOf = (sqlite: DatabaseSync, agentId: string): MemorySuggestion[] =>
  sqlite
    .prepare('SELECT * FROM memory_suggestions WHERE agent_id = ? ORDER BY at, rowid')
    .all(agentId)
    .map((row) => RowSchema.parse(row))

const WaitingRows = z.array(z.object({ agentId: z.string(), count: z.int(), at: z.string() }))

/** Who waits for the person, with how much and since when. */
export const waitingAgents = (sqlite: DatabaseSync) =>
  WaitingRows.parse(
    sqlite
      .prepare(
        `SELECT agent_id AS agentId, COUNT(*) AS count, MAX(at) AS at FROM memory_suggestions
         GROUP BY agent_id ORDER BY agent_id`,
      )
      .all(),
  )

export function suggestionOf(sqlite: DatabaseSync, agentId: string, id: string): MemorySuggestion {
  const found = suggestionsOf(sqlite, agentId).find((one) => one.id === id)
  if (!found) throw new HttpError(404, 'not_found', 'This suggestion isn’t there any more.')
  return found
}

export function dropSuggestion(sqlite: DatabaseSync, id: string): void {
  sqlite.prepare('DELETE FROM memory_suggestions WHERE id = ?').run(id)
}
