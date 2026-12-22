import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redactKeys } from '../../redact-keys.ts'
import { STEP_GAP, type Entry, type History, type ToolCall } from './types.ts'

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

/** Every text in plain data without its keys. The names of fields are a model's words too. */
function plainWithoutKeys(value: unknown): unknown {
  if (typeof value === 'string') return redactKeys(value)
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map(plainWithoutKeys)
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [redactKeys(name), plainWithoutKeys(item)]),
  )
}

/** The calls as they are stored, and as the next request repeats them. */
export const callsWithoutKeys = (calls: readonly ToolCall[]): ToolCall[] =>
  calls.map(({ callId, name, args }) => ({
    callId: redactKeys(callId),
    name: redactKeys(name),
    args: plainWithoutKeys(args),
  }))

interface NewEntry extends SessionKey {
  runId: string
  turnId: string
  /** The model call it belongs to. */
  step?: number
}

/** Call it inside a transaction: the next number is read and written together. */
export function addEntry(
  sqlite: DatabaseSync,
  entry: NewEntry & { role: 'user' | 'assistant'; text: string; calls?: readonly ToolCall[] },
  now: string,
): void {
  insert(sqlite, entry, entry.role, now, [
    { kind: 'text', text: redactKeys(entry.text) },
    ...callsWithoutKeys(entry.calls ?? []).map((call) => ({ kind: 'tool_call', ...call })),
  ])
}

/** The result of one call. A second one for the same call changes nothing. `call`: its place in the step, from 1. */
export function addResult(
  sqlite: DatabaseSync,
  entry: NewEntry & { step: number; call: number; callId: string; ok: boolean; text: string },
  now: string,
): void {
  const { runId, step, call, callId, ok, text } = entry
  const there = sqlite
    .prepare(
      `SELECT 1 FROM score_entries WHERE run_id = ? AND role = 'tool' AND step = ? AND json_extract(parts, '$[0].call') = ?`,
    )
    .get(runId, step, call)
  if (there) return
  insert(sqlite, entry, 'tool', now, [
    { kind: 'tool_result', call, callId: redactKeys(callId), ok, text: redactKeys(text) },
  ])
}

function insert(
  sqlite: DatabaseSync,
  entry: NewEntry,
  role: Entry['role'],
  now: string,
  parts: object[],
): void {
  sqlite
    .prepare(
      `INSERT INTO score_entries (agent_id, session_id, seq, run_id, turn_id, step, role, parts, created_at)
       SELECT ?1, ?2, COALESCE(MAX(seq), 0) + 1, ?3, ?4, ?5, ?6, ?7, ?8
       FROM score_entries WHERE agent_id = ?1 AND session_id = ?2`,
    )
    .run(
      entry.agentId,
      entry.sessionId,
      entry.runId,
      entry.turnId,
      entry.step ?? null,
      role,
      JSON.stringify(parts),
      now,
    )
}

const PartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({
    kind: z.literal('tool_call'),
    callId: z.string(),
    name: z.string(),
    args: z.unknown(),
  }),
  z.object({
    kind: z.literal('tool_result'),
    callId: z.string(),
    ok: z.boolean(),
    text: z.string(),
  }),
])
type Part = z.infer<typeof PartSchema>
const PartsSchema = z
  .string()
  .transform((value) => JSON.parse(value) as unknown)
  .pipe(z.array(PartSchema))
const textOf = (parts: readonly Part[]): string =>
  parts.map((part) => (part.kind === 'text' ? part.text : '')).join('')

const EntrySchema = z.object({
  seq: z.int().positive(),
  run_id: z.string(),
  turn_id: z.string(),
  step: z.int().nullable(),
  role: z.enum(['user', 'assistant', 'tool']),
  parts: PartsSchema,
})

/** The entry as the request builder takes it. Whether a call was started is what its own row says, however a run ended. */
function entryOf(sqlite: DatabaseSync, row: unknown): Entry {
  const { seq, run_id, turn_id, step, role, parts } = EntrySchema.parse(row)
  const entry: Entry = { seq, turnId: turn_id, role, text: textOf(parts) }
  const calls = parts.filter((part) => part.kind === 'tool_call')
  if (calls.length > 0) {
    const started = new Set(
      sqlite
        .prepare('SELECT call FROM score_tool_runs WHERE run_id = ? AND step = ?')
        .all(run_id, step)
        .map((found) => found['call']),
    )
    entry.calls = calls.map(({ callId, name, args }, index) => ({
      ...{ callId, name, args },
      started: started.has(index + 1),
    }))
  }
  const results = parts.filter((part) => part.kind === 'tool_result')
  if (results.length > 0)
    entry.results = results.map(({ callId, ok, text }) => ({ callId, ok, text }))
  return entry
}

/** Never more than the request counts for it (`sizeOf` in context.ts), so nothing is left out here that would have fitted. */
function bytesOf({ text, calls = [], results = [] }: Entry): number {
  let bytes = calls.length > 0 && text.trim() === '' ? 0 : Buffer.byteLength(text)
  for (const { name, args } of calls)
    bytes += Buffer.byteLength(name) + Buffer.byteLength(JSON.stringify(args) ?? '')
  for (const result of results) bytes += Buffer.byteLength(result.text)
  return bytes
}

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
  const live = `agent_id = ? AND session_id = ? AND rewound_at IS NULL AND role IN ('user', 'assistant', 'tool')`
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
      `SELECT seq, run_id, turn_id, step, role, parts FROM score_entries
       WHERE ${live} AND seq < (SELECT MIN(seq) FROM score_entries WHERE run_id = ?) ORDER BY seq DESC`,
    )
    .iterate(agentId, sessionId, runId)
  for (const row of rows) {
    if (!begins.has(TurnIdSchema.parse(row).turn_id)) continue
    const entry = entryOf(sqlite, row)
    bytes += bytesOf(entry)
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

/**
 * The run's reply as the transcript has it: the texts of its steps, joined as the chat shows them. Null when it said nothing
 * and asked for nothing yet; empty when it only used tools.
 */
export function replyOf(sqlite: DatabaseSync, runId: string): string | null {
  const steps = sqlite
    .prepare("SELECT parts FROM score_entries WHERE run_id = ? AND role = 'assistant' ORDER BY seq")
    .all(runId)
  if (steps.length === 0) return null
  let reply = ''
  for (const row of steps) {
    const text = textOf(PartsSchema.parse(row['parts']))
    if (text !== '') reply += reply.trim() === '' ? text : STEP_GAP + text
  }
  return reply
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
