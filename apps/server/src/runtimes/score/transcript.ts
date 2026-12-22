import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redactKeys } from '../../redact-keys.ts'
import type { Entry, History } from './types.ts'

// What the model said and heard (RT-runtime.md 8.1): the real text without keys. The chat has a redaction of its own.

export interface SessionKey {
  agentId: string
  sessionId: string
}

export function upsertSession(
  sqlite: DatabaseSync,
  session: SessionKey & { roomId: string; jobId: string },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO score_sessions (agent_id, session_id, room_id, job_id, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (agent_id, session_id) DO NOTHING`,
    )
    .run(session.agentId, session.sessionId, session.roomId, session.jobId, now)
}

/** Call it inside a transaction: the next number is read and written together. */
export function addEntry(
  sqlite: DatabaseSync,
  entry: SessionKey & { runId: string; turnId: string; role: Entry['role']; text: string },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO score_entries (agent_id, session_id, seq, run_id, turn_id, role, parts, created_at)
       SELECT ?1, ?2, COALESCE(MAX(seq), 0) + 1, ?3, ?4, ?5, ?6, ?7
       FROM score_entries WHERE agent_id = ?1 AND session_id = ?2`,
    )
    .run(
      entry.agentId,
      entry.sessionId,
      entry.runId,
      entry.turnId,
      entry.role,
      JSON.stringify([{ kind: 'text', text: redactKeys(entry.text) }]),
      now,
    )
}

const PartsSchema = z
  .string()
  .transform((value) => JSON.parse(value) as unknown)
  .pipe(z.array(z.object({ kind: z.literal('text'), text: z.string() })))
  .transform((parts) => parts.map((part) => part.text).join(''))
const EntrySchema = z
  .object({
    seq: z.int().positive(),
    turn_id: z.string(),
    role: z.enum(['user', 'assistant']),
    parts: PartsSchema,
  })
  .transform((row): Entry => ({
    seq: row.seq,
    turnId: row.turn_id,
    role: row.role,
    text: row.parts,
  }))

const TurnIdSchema = z.object({ turn_id: z.string() })
const TurnSchema = TurnIdSchema.extend({ first: z.int() })

/**
 * What the model gets before `runId`'s own entries: the newest whole turns that have at most `maxBytes` of text together, or
 * all of them. No text older than that is parsed. A turn without a reply is left out: the next input repeats its messages
 * (`lastReply` in domain/exchanges/context.ts), and a request the provider refused isn't sent again and again.
 */
export function liveEntries(
  sqlite: DatabaseSync,
  { agentId, sessionId }: SessionKey,
  runId: string,
  maxBytes: number | null,
): History {
  const live = `agent_id = ? AND session_id = ? AND rewound_at IS NULL AND role IN ('user', 'assistant')`
  /** Where each turn with a reply begins. One pass over the chat: `rewound_at` lies behind the text, so a pass costs time. */
  const begins = new Map(
    sqlite
      .prepare(
        `SELECT turn_id, MIN(seq) AS first FROM score_entries WHERE ${live}
         GROUP BY turn_id HAVING TOTAL(role = 'assistant') > 0`,
      )
      .all(agentId, sessionId)
      .map((row) => TurnSchema.parse(row))
      .map(({ turn_id, first }) => [turn_id, first]),
  )
  const newestFirst: Entry[] = []
  let bytes = 0
  const rows = sqlite
    .prepare(
      `SELECT seq, turn_id, role, parts FROM score_entries
       WHERE ${live} AND seq < (SELECT MIN(seq) FROM score_entries WHERE run_id = ?) ORDER BY seq DESC`,
    )
    .iterate(agentId, sessionId, runId)
  for (const row of rows) {
    if (!begins.has(TurnIdSchema.parse(row).turn_id)) continue
    const entry = EntrySchema.parse(row)
    bytes += Buffer.byteLength(entry.text)
    if (maxBytes === null || bytes <= maxBytes) {
      newestFirst.push(entry)
      continue
    }
    // This entry's turn doesn't fit, so none of it is sent.
    const older = (turnId: string) => begins.get(turnId)! <= entry.seq
    return {
      entries: newestFirst.filter(({ turnId }) => !older(turnId)).reverse(),
      olderTurns: [...begins.keys()].filter(older).length,
    }
  }
  return { entries: newestFirst.reverse(), olderTurns: 0 }
}

/** The run's reply as the transcript has it, or null when it has none yet. */
export function replyOf(sqlite: DatabaseSync, runId: string): string | null {
  const row = sqlite
    .prepare(
      "SELECT parts FROM score_entries WHERE run_id = ? AND role = 'assistant' ORDER BY seq DESC LIMIT 1",
    )
    .get(runId)
  return row === undefined ? null : z.object({ parts: PartsSchema }).parse(row).parts
}

/** Before the room's `jobs`, which the sessions point at. `model_calls` stay: reports need them and they hold no text. */
export function deleteScoreRowsOfRoom(sqlite: DatabaseSync, roomId: string): void {
  sqlite
    .prepare(
      `DELETE FROM score_entries WHERE (agent_id, session_id) IN
         (SELECT agent_id, session_id FROM score_sessions WHERE room_id = ?)`,
    )
    .run(roomId)
  sqlite.prepare('DELETE FROM score_sessions WHERE room_id = ?').run(roomId)
}

/** Before the run itself, which the entries point at. A session goes with its last entry; `model_calls` stay. */
export function deleteScoreRowsOfRun(sqlite: DatabaseSync, runId: string): void {
  const sessions = sqlite
    .prepare('SELECT DISTINCT agent_id, session_id FROM score_entries WHERE run_id = ?')
    .all(runId) as { agent_id: string; session_id: string }[]
  sqlite.prepare('DELETE FROM score_entries WHERE run_id = ?').run(runId)
  for (const { agent_id, session_id } of sessions)
    sqlite
      .prepare(
        `DELETE FROM score_sessions WHERE agent_id = ?1 AND session_id = ?2
         AND NOT EXISTS (SELECT 1 FROM score_entries WHERE agent_id = ?1 AND session_id = ?2)`,
      )
      .run(agent_id, session_id)
}
