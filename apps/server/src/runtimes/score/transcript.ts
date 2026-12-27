import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redactKeys, valueWithoutKeys } from '../../redact-keys.ts'
import { summaryEntry } from './compaction-plan.ts'
import { entryBytes } from './context.ts'
import type { HeldPictures } from './picture-rules.ts'
import { personPictures } from './pictures.ts'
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

/** The calls as they are stored, and as the next request repeats them. */
export const callsWithoutKeys = (calls: readonly ToolCall[]): ToolCall[] =>
  calls.map(({ callId, name, args }) => ({
    callId: redactKeys(callId),
    name: redactKeys(name),
    args: valueWithoutKeys(args),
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
  entry: NewEntry & {
    role: 'user' | 'assistant'
    text: string
    calls?: readonly ToolCall[]
    /** Pictures that this step was answered without (`heldPictures`). */
    held?: HeldPictures
  },
  now: string,
): void {
  const held = [...(entry.held ?? [])].map(([mediaId, why]) => ({ mediaId, why }))
  insert(sqlite, entry, entry.role, now, [
    { kind: 'text', text: redactKeys(entry.text) },
    ...callsWithoutKeys(entry.calls ?? []).map((call) => ({ kind: 'tool_call', ...call })),
    ...(held.length > 0 ? [{ kind: 'pictures_held', held }] : []),
  ])
}

/** The result of one call. A second one for the same call changes nothing. `call`: its place in the step, from 1. */
export function addResult(
  sqlite: DatabaseSync,
  entry: NewEntry & {
    step: number
    call: number
    callId: string
    ok: boolean
    text: string
    picture?: string | undefined
  },
  now: string,
): void {
  const { agentId, sessionId, runId, step, call, callId, ok, text, picture } = entry
  const there = sqlite
    .prepare(
      `SELECT 1 FROM score_entries WHERE agent_id = ? AND session_id = ? AND run_id = ? AND role = 'tool' AND step = ?
       AND json_extract(parts, '$[0].call') = ?`,
    )
    .get(agentId, sessionId, runId, step, call)
  if (there) return
  insert(sqlite, entry, 'tool', now, [
    {
      ...{ kind: 'tool_result', call, callId: redactKeys(callId), ok, text: redactKeys(text) },
      ...(picture === undefined ? {} : { picture }),
    },
  ])
}

/**
 * A summary in the place of everything up to `coversTo`. False when it can't count, and then nothing is stored: since it was
 * begun, what it covers or the turn it was made in was taken back, or another summary covers as much; or it would cover part
 * of a turn, or of the run that asks for it. Call it inside a transaction.
 */
export function addSummary(
  sqlite: DatabaseSync,
  summary: {
    session: SessionKey
    runId: string
    /** Null for one a person asked for: it belongs to no turn. */
    turnId: string | null
    text: string
    coversTo: number
  },
  now: string,
): boolean {
  const { session, runId, turnId, text, coversTo } = summary
  const { agentId, sessionId } = session
  const fits = sqlite
    .prepare(
      `WITH live AS (SELECT seq, run_id, turn_id, role, covers_to FROM score_entries
         WHERE agent_id = ?1 AND session_id = ?2 AND rewound_at IS NULL),
       said AS (SELECT * FROM live WHERE role != 'summary')
       SELECT 1 WHERE EXISTS (SELECT 1 FROM said WHERE seq = ?3)
         AND (SELECT turn_id FROM said WHERE seq = ?3)
           IS NOT (SELECT turn_id FROM said WHERE seq > ?3 ORDER BY seq LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM live WHERE covers_to >= ?3)
         AND NOT EXISTS (SELECT 1 FROM said WHERE run_id = ?4 AND seq <= ?3)
         AND (?5 IS NULL OR EXISTS (SELECT 1 FROM said WHERE turn_id = ?5))`,
    )
    .get(agentId, sessionId, coversTo, runId, turnId)
  if (!fits) return false
  insert(sqlite, { ...session, runId, turnId, coversTo }, 'summary', now, [
    { kind: 'text', text: redactKeys(text) },
  ])
  return true
}

function insert(
  sqlite: DatabaseSync,
  entry: Omit<NewEntry, 'turnId'> & { turnId: string | null; coversTo?: number },
  role: Entry['role'] | 'summary',
  now: string,
  parts: object[],
): void {
  sqlite
    .prepare(
      `INSERT INTO score_entries (agent_id, session_id, seq, run_id, turn_id, step, role, parts, created_at, covers_to)
       SELECT ?1, ?2, COALESCE(MAX(seq), 0) + 1, ?3, ?4, ?5, ?6, ?7, ?8, ?9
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
      entry.coversTo ?? null,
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
    picture: z.string().optional(),
  }),
  // For `heldPictures` only.
  z.object({ kind: z.literal('pictures_held') }),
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
    entry.results = results.map(({ callId, ok, text, picture }) => ({
      ...{ callId, ok, text },
      ...(picture === undefined ? {} : { picture }),
    }))
  return entry
}

/** The entries with the pictures of the person's messages they stand for. */
function withPictures(sqlite: DatabaseSync, session: SessionKey, entries: Entry[]): Entry[] {
  const said = entries.flatMap(({ role, turnId }) => (role === 'user' ? [turnId] : []))
  const found = personPictures(sqlite, session, said)
  if (found.size === 0) return entries
  return entries.map((entry) => {
    const pictures = entry.role === 'user' ? found.get(entry.turnId) : undefined
    return pictures ? { ...entry, pictures } : entry
  })
}

const TurnIdSchema = z.object({ turn_id: z.string() })
const TurnSchema = z.object({
  turn_id: z.string().nullable(),
  /** Its first entry, summaries aside. */
  first: z.int().nullable(),
  replied: z.union([z.literal(0), z.literal(1)]),
  /** The newest summary that was made in it. */
  summary: z.int().nullable(),
})
const SummarySchema = z.object({ parts: PartsSchema, covers_to: z.int() })

/**
 * Where the newest turn begins that paid for a summary and has none, if that was after the entry `newest`. One that was
 * stopped, or cut off by a restart, says nothing about the next.
 */
function failedSince(sqlite: DatabaseSync, session: SessionKey, newest: number): number | null {
  const row = sqlite
    .prepare(
      `SELECT MIN(e.seq) AS first FROM score_entries e JOIN runs r ON r.id = e.run_id
       WHERE e.agent_id = ? AND e.session_id = ? AND e.rewound_at IS NULL AND r.status IN ('completed', 'failed')
         AND EXISTS (SELECT 1 FROM model_calls c WHERE c.run_id = r.id AND c.purpose = 'compact')
       GROUP BY e.run_id HAVING first > ? AND MAX(e.role = 'summary') = 0 ORDER BY first DESC LIMIT 1`,
    )
    .get(session.agentId, session.sessionId, newest)
  return row === undefined ? null : z.int().parse(row['first'])
}

/**
 * What the model gets before `runId`'s own entries: the newest live summary, then the newest whole turns after the point it
 * covers that have at most `maxBytes` of text together with it, or all of them. No text older than that is parsed. A turn
 * without a reply is left out: the next input repeats its messages (`lastReply` in domain/exchanges/context.ts), and a request
 * the provider refused isn't sent again and again. The summary may be one that this very run made.
 */
export function liveEntries(
  sqlite: DatabaseSync,
  session: SessionKey,
  runId: string,
  maxBytes: number | null,
): History {
  const { agentId, sessionId } = session
  const live = 'agent_id = ? AND session_id = ? AND rewound_at IS NULL'
  /** One pass over the chat: `rewound_at` lies behind the text, so a pass costs time. */
  const turns = sqlite
    .prepare(
      `SELECT turn_id, MIN(seq) FILTER (WHERE role != 'summary') AS first, MAX(role = 'assistant') AS replied,
         MAX(seq) FILTER (WHERE role = 'summary') AS summary
       FROM score_entries WHERE ${live} GROUP BY turn_id`,
    )
    .all(agentId, sessionId)
    .map((row) => TurnSchema.parse(row))
  const newest = Math.max(0, ...turns.map((turn) => turn.summary ?? 0))
  const found = sqlite
    .prepare(
      'SELECT parts, covers_to FROM score_entries WHERE agent_id = ? AND session_id = ? AND seq = ?',
    )
    .get(agentId, sessionId, newest)
  const { covers_to: covered, parts } = found
    ? SummarySchema.parse(found)
    : { covers_to: 0, parts: [] }
  /** Where each turn with a reply begins that the summary doesn't cover. */
  const begins = new Map<string, number>()
  let standsFor = 0
  for (const { turn_id, first, replied } of turns) {
    if (!replied || turn_id === null || first === null) continue
    if (first > covered) begins.set(turn_id, first)
    else standsFor += 1
  }
  const failedAt = failedSince(sqlite, { agentId, sessionId }, newest)
  const failed = failedAt === null ? {} : { failedAt }
  const summary = found ? [summaryEntry(newest, textOf(parts), standsFor)] : []

  const newestFirst: Entry[] = []
  let bytes = summary.reduce((sum, entry) => sum + entryBytes(entry), 0)
  // A helper writes under its parent's run in a session of its own, with numbers of its own. A run that has said nothing here
  // yet has everything before it.
  const rows = sqlite
    .prepare(
      `SELECT seq, run_id, turn_id, step, role, parts FROM score_entries
       WHERE ${live} AND role != 'summary' AND seq > ? AND seq < COALESCE(
         (SELECT MIN(seq) FROM score_entries WHERE agent_id = ? AND session_id = ? AND run_id = ? AND role != 'summary'),
         9223372036854775807)
       ORDER BY seq DESC`,
    )
    .iterate(agentId, sessionId, covered, agentId, sessionId, runId)
  for (const row of rows) {
    if (!begins.has(TurnIdSchema.parse(row).turn_id)) continue
    const entry = entryOf(sqlite, row)
    bytes += entryBytes(entry)
    if (maxBytes === null || bytes <= maxBytes) {
      newestFirst.push(entry)
      continue
    }
    // This entry's turn doesn't fit, so none of it is sent.
    const older = (turnId: string) => begins.get(turnId)! <= entry.seq
    return {
      entries: withPictures(sqlite, session, [
        ...summary,
        ...newestFirst.filter(({ turnId }) => !older(turnId)).reverse(),
      ]),
      olderTurns: [...begins.keys()].filter(older).length,
      ...failed,
    }
  }
  const entries = withPictures(sqlite, session, [...summary, ...newestFirst.reverse()])
  return { entries, olderTurns: 0, ...failed }
}

/** The session a run was started in. Its helpers have others. */
function sessionOf(sqlite: DatabaseSync, runId: string): SessionKey {
  const run = sqlite.prepare('SELECT profile, session_id FROM runs WHERE id = ?').get(runId)
  return { agentId: String(run?.['profile']), sessionId: String(run?.['session_id']) }
}

/**
 * The run's reply as the transcript has it: the texts of its steps, joined as the chat shows them. Null when it said nothing
 * and asked for nothing yet; empty when it only used tools.
 */
export function replyOf(
  sqlite: DatabaseSync,
  runId: string,
  { agentId, sessionId }: SessionKey = sessionOf(sqlite, runId),
): string | null {
  const steps = sqlite
    .prepare(
      `SELECT parts FROM score_entries WHERE agent_id = ? AND session_id = ? AND run_id = ? AND role = 'assistant'
       ORDER BY seq`,
    )
    .all(agentId, sessionId, runId)
  if (steps.length === 0) return null
  let reply = ''
  for (const row of steps) {
    const text = textOf(PartsSchema.parse(row['parts']))
    if (text !== '') reply += reply.trim() === '' ? text : STEP_GAP + text
  }
  return reply
}

/** Whether a summary was stored in this run's own session while it ran. */
export function madeSummary(sqlite: DatabaseSync, runId: string): boolean {
  const { agentId, sessionId } = sessionOf(sqlite, runId)
  const row = sqlite
    .prepare(
      `SELECT 1 FROM score_entries WHERE agent_id = ? AND session_id = ? AND run_id = ? AND role = 'summary' LIMIT 1`,
    )
    .get(agentId, sessionId, runId)
  return row !== undefined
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
