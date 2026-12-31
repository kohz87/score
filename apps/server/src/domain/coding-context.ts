import type { ChatShortening } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import type { SizeReading } from '../engines/registry.ts'
import { redactBounded } from '../redact.ts'
import { CHAT_FULL_AT } from './chat-full.ts'
import { goalAtWork } from './goals/at-work.ts'
import { sessionFor, sessionOwner } from './job-sessions.ts'
import { MessageRunSchema } from './message-runs-turns.ts'
import { readPending, withoutFirstLines } from './message-runs-stream.ts'
import { isLaterPart } from './reply-parts.ts'

// How full the chat of a Claude Code agent is, and where it was shortened: the only SQL on the tables of 0183. The page reads it
// beside the messages; no message, note or export holds any of it.

/** It shortens this much earlier, whatever number it was given (docs/runbooks/context-size-real-check.md). */
const SHORTENS_BEFORE = 33_000
/** A summary has some thousand characters. */
const SUMMARY_BYTES = 64 * 1024

const fullAt = (window: number): number => Math.min(CHAT_FULL_AT, window)
export const percentOf = (used: number | null, window: number | null): number | null =>
  used === null || window === null ? null : Math.round((100 * used) / fullAt(window))

export interface ChatOfAgent {
  jobId: string
  agentId: string
}

/**
 * The chat the agent works in for this one: while a goal is at work here, that is the goal's room. What the person sees and
 * shortens is always the session that their next message is about.
 */
export function chatAtWork(sqlite: DatabaseSync, { jobId, agentId }: ChatOfAgent): ChatOfAgent {
  if (!goalAtWork(sqlite, jobId)) return { jobId, agentId }
  const room = sqlite
    .prepare(
      `SELECT job_id AS jobId FROM goal_rooms WHERE chat_job_id = ?1
         AND EXISTS (SELECT 1 FROM coding_sessions s WHERE s.job_id = goal_rooms.job_id AND s.agent_id = ?2)`,
    )
    .get(jobId, agentId) as { jobId: string } | undefined
  return { jobId: room?.jobId ?? jobId, agentId }
}

/** Of a session as Score names it. */
export function chatOfSession(
  sqlite: DatabaseSync,
  { agentId, sessionId }: { agentId: string; sessionId: string },
): ChatOfAgent | null {
  const jobId = sessionOwner(sqlite, agentId, sessionId)?.jobId ?? null
  return jobId === null ? null : chatAtWork(sqlite, { jobId, agentId })
}

const SizeRow = z.object({
  used: z.int().nullable(),
  window: z.int().nullable(),
  model: z.string().nullable(),
})

/**
 * Null: not known. So it is after a turn of an older Score, and once the agent has another session of its program. Without `used`:
 * the chat was shortened, and no message has told since how much is left.
 */
export function chatSize(
  sqlite: DatabaseSync,
  { jobId, agentId }: ChatOfAgent,
): SizeReading | null {
  const row = sqlite
    .prepare(
      `SELECT c.used, c.window, c.model FROM coding_context c
       JOIN coding_sessions s ON s.job_id = c.job_id AND s.agent_id = c.agent_id AND s.session_id = c.session_id
       WHERE c.job_id = ?1 AND c.agent_id = ?2 AND NOT EXISTS (
         SELECT 1 FROM message_runs later JOIN message_runs its ON its.run_id = c.run_id
         WHERE later.job_id = ?1 AND later.agent_id = ?2 AND later.run_id IS NOT NULL
           AND later.state NOT IN ('pending', 'active') AND later.rowid > its.rowid)`,
    )
    .get(jobId, agentId)
  if (!row) return null
  const { used, window, model } = SizeRow.parse(row)
  if (window === null) return null
  const full = fullAt(window)
  return {
    ...{ window: full, used, model: model ?? '', source: 'provider_usage', parts: [] },
    autoCompactAt: Math.max(1, full - SHORTENS_BEFORE),
  }
}

/** A turn of its, or its shortening, that has begun or waits in any chat: one at a time. */
export function agentAtWork(
  sqlite: DatabaseSync,
  { jobId, agentId }: ChatOfAgent,
): 'compacting' | 'working' | null {
  if (runningCompactions(sqlite, jobId).some((run) => run.agentId === agentId)) return 'compacting'
  const works = sqlite
    .prepare(
      `SELECT 1 FROM message_runs WHERE agent_id = ?1 AND state IN ('pending', 'active')
       UNION ALL SELECT 1 FROM runs WHERE profile = ?1 AND status IN ('queued', 'running', 'waiting_for_approval') LIMIT 1`,
    )
    .get(agentId)
  return works ? 'working' : null
}

export function beginCompaction(sqlite: DatabaseSync, runId: string, chat: ChatOfAgent): void {
  sqlite
    .prepare('INSERT INTO coding_compactions (run_id, job_id, agent_id) VALUES (?, ?, ?)')
    .run(runId, chat.jobId, chat.agentId)
}
/** The runs that shorten a chat of this job now, also in the room where a goal of it is worked on. */
export function runningCompactions(
  sqlite: DatabaseSync,
  jobId: string,
): { runId: string; agentId: string }[] {
  return z.array(z.object({ runId: z.string(), agentId: z.string() })).parse(
    sqlite
      .prepare(
        `SELECT c.run_id AS runId, c.agent_id AS agentId FROM coding_compactions c JOIN runs r ON r.id = c.run_id
         WHERE (c.job_id = ?1 OR c.job_id IN (SELECT job_id FROM goal_rooms WHERE chat_job_id = ?1))
           AND r.status IN ('queued', 'running', 'waiting_for_approval')`,
      )
      .all(jobId),
  )
}
const isCompaction = (sqlite: DatabaseSync, runId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM coding_compactions WHERE run_id = ?').get(runId) !== undefined

interface Of extends ChatOfAgent {
  runId: string
  now: string
}

/** The page hears of it through the event that an older page knows too; it reads the rest again. */
function tell(
  sqlite: DatabaseSync,
  id: string,
  { jobId, agentId }: ChatOfAgent,
): DomainEventDraft[] {
  const job = sqlite.prepare('SELECT room_id FROM jobs WHERE id = ?').get(jobId)
  if (!job) return []
  const roomId = String(job['room_id'])
  return [
    {
      type: 'session.compacted',
      data: {
        ...{ commandId: `shortened:${id}`, agentId, roomId },
        sessionId: sessionFor(sqlite, { roomId, jobId, agentId }),
        ...{ status: 'compacted', reason: null, keepRecent: null, before: null, after: null },
        memoryNote: null,
      },
    },
  ]
}

/** What the program held with its last message. The first one after a shortening is also what that came to. */
export function noteSize(
  sqlite: DatabaseSync,
  { jobId, agentId, runId, now }: Of,
  { used, model }: { used: number; model: string | null },
): DomainEventDraft[] {
  const session = sqlite
    .prepare('SELECT session_id AS id FROM coding_sessions WHERE job_id = ? AND agent_id = ?')
    .get(jobId, agentId) as { id: string } | undefined
  if (!session) return []
  // A shortening is no turn: the last turn stays the one it is.
  const turn = isCompaction(sqlite, runId) ? null : runId
  sqlite
    .prepare(
      `INSERT INTO coding_context (job_id, agent_id, session_id, run_id, model, used, at) VALUES (?1, ?2, ?3, coalesce(?4, ?5), ?6, ?7, ?8)
       ON CONFLICT DO UPDATE SET run_id = coalesce(?4, run_id), used = excluded.used, at = excluded.at,
         window = CASE WHEN excluded.model IS NULL OR model IS excluded.model THEN window END,
         model = coalesce(excluded.model, model), session_id = excluded.session_id`,
    )
    .run(jobId, agentId, session.id, turn, runId, model, used, now)
  const open = sqlite
    .prepare(
      'UPDATE coding_shortenings SET after = ? WHERE job_id = ? AND agent_id = ? AND after IS NULL RETURNING id',
    )
    .all(used, jobId, agentId) as { id: string }[]
  const last = open.at(-1)
  return last && turn !== null ? tell(sqlite, last.id, { jobId, agentId }) : []
}

/** Told at the end of a turn only, for all that happened in it. */
export function noteWindow(sqlite: DatabaseSync, { jobId, agentId, runId }: Of, window: number) {
  sqlite
    .prepare('UPDATE coding_context SET window = ? WHERE job_id = ? AND agent_id = ?')
    .run(window, jobId, agentId)
  return sqlite
    .prepare(
      'UPDATE coding_shortenings SET window = ? WHERE run_id = ? AND window IS NULL RETURNING id',
    )
    .all(window, runId)
    .slice(-1)
    .flatMap(({ id }) =>
      isCompaction(sqlite, runId) ? [] : tell(sqlite, String(id), { jobId, agentId }),
    )
}

/** The turn ended, whatever it told: the size holds for it too. */
export function sizeHolds(sqlite: DatabaseSync, { jobId, agentId, runId }: Omit<Of, 'now'>): void {
  if (isCompaction(sqlite, runId)) return
  sqlite
    .prepare(
      `UPDATE coding_context SET run_id = ?1 WHERE job_id = ?2 AND agent_id = ?3
         AND session_id = (SELECT session_id FROM runs WHERE id = ?1)`,
    )
    .run(runId, jobId, agentId)
}

/** The length of a reply so far, with what is held back of it until it is sure to hold no secret. */
function replySoFar(
  sqlite: DatabaseSync,
  runId: string,
): { messageId: string; length: number } | null {
  const value = sqlite.prepare('SELECT * FROM message_runs WHERE run_id = ?').get(runId)
  if (!value) return null
  const { message_id: messageId, pending } = MessageRunSchema.parse(value)
  if (messageId === null) return null
  const row = sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(messageId)
  if (!row) return null
  const parts = JSON.parse(String(row['parts'])) as { kind: string; text?: string }[]
  const text = parts.findLast((part) => part.kind === 'text')?.text ?? ''
  // What was held as the reply went on in this message stands in the one above already, and an empty line isn't shown first.
  const { text: held, shown } = readPending(pending)
  const own = held.slice(shown)
  const begins = text === '' && isLaterPart(sqlite, messageId)
  return { messageId, length: text.length + (begins ? withoutFirstLines(own) : own).length }
}

/** The reply begins in another message now, and nothing stood in the one before. */
export function moveShortenings(
  sqlite: DatabaseSync,
  from: string,
  to: string,
): DomainEventDraft[] {
  return z
    .array(z.object({ id: z.string(), jobId: z.string(), agentId: z.string() }))
    .parse(
      sqlite
        .prepare(
          `UPDATE coding_shortenings SET message_id = ?, text_place = 0 WHERE message_id = ?
           RETURNING id, job_id AS jobId, agent_id AS agentId`,
        )
        .all(to, from),
    )
    .flatMap(({ id, ...chat }) => tell(sqlite, id, chat))
}

export function noteShortened(
  sqlite: DatabaseSync,
  { jobId, agentId, runId, now }: Of,
  { byYou, before }: { byYou: boolean; before: number | null },
): DomainEventDraft[] {
  const known = sqlite
    .prepare('SELECT used, window FROM coding_context WHERE job_id = ? AND agent_id = ?')
    .get(jobId, agentId) as { used: number | null; window: number | null } | undefined
  const reply = replySoFar(sqlite, runId)
  const id = randomUUID()
  sqlite
    .prepare(
      `INSERT INTO coding_shortenings (id, job_id, agent_id, run_id, message_id, text_place, by_you, before, window, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, jobId, agentId, runId, reply?.messageId ?? null, reply?.length ?? null],
      ...[Number(byYou), before ?? known?.used ?? null, known?.window ?? null, now],
    )
  // What it held before is no longer so. Until a message tells the new size, none is known.
  sqlite
    .prepare('UPDATE coding_context SET used = NULL WHERE job_id = ? AND agent_id = ?')
    .run(jobId, agentId)
  // The answer to who asked for it comes by itself, once the new size is known.
  return isCompaction(sqlite, runId) ? [] : tell(sqlite, id, { jobId, agentId })
}

/** Redacted like all that a program says. */
export function noteSummary(sqlite: DatabaseSync, { jobId, agentId, runId }: Of, text: string) {
  return sqlite
    .prepare(
      `UPDATE coding_shortenings SET summary = ? WHERE id =
         (SELECT id FROM coding_shortenings WHERE run_id = ? AND summary IS NULL ORDER BY rowid DESC LIMIT 1) RETURNING id`,
    )
    .all(redactBounded(text, SUMMARY_BYTES), runId)
    .flatMap(({ id }) =>
      isCompaction(sqlite, runId) ? [] : tell(sqlite, String(id), { jobId, agentId }),
    )
}

const ShorteningRow = z
  .object({
    ...{ jobId: z.string(), inGoal: z.int() },
    ...{ id: z.string(), agentId: z.string(), at: z.string(), messageId: z.string().nullable() },
    ...{ textAt: z.int().nullable(), byYou: z.int(), kept: z.int() },
    ...{ before: z.int().nullable(), after: z.int().nullable(), window: z.int().nullable() },
  })
  .transform(({ window, byYou, kept, inGoal, before, after, ...row }): ChatShortening => ({
    ...row,
    ...{ inGoal: inGoal === 1, byYou: byYou === 1, hasSummary: kept === 1 },
    ...{ before: percentOf(before, window), after: percentOf(after, window) },
  }))
const COLUMNS = `s.id, s.agent_id AS agentId, s.at, s.by_you AS byYou, s.summary IS NOT NULL AS kept, s.before, s.after, s.window`

/** Where the chats of a room were shortened, oldest first; also in the rooms where their goals were worked on. */
export const shorteningsOf = (sqlite: DatabaseSync, roomId: string): ChatShortening[] =>
  z.array(ShorteningRow).parse(
    sqlite
      .prepare(
        `SELECT ${COLUMNS}, s.job_id AS jobId, 0 AS inGoal, s.message_id AS messageId, s.text_place AS textAt, s.rowid AS place
         FROM coding_shortenings s JOIN jobs j ON j.id = s.job_id WHERE j.room_id = ?1
         UNION ALL
         SELECT ${COLUMNS}, g.chat_job_id, 1, NULL, NULL, s.rowid
         FROM coding_shortenings s JOIN goal_rooms g ON g.job_id = s.job_id JOIN jobs j ON j.id = g.chat_job_id
         WHERE j.room_id = ?1 ORDER BY at, place`,
      )
      .all(roomId),
  )
/** Whether the lines of a room have to say whose chat it was. */
export const hasSeveralAgents = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM rooms WHERE id = ? AND kind <> 'direct' AND json_array_length(members) > 1`,
    )
    .get(roomId) !== undefined
/** What this run came to; null when it shortened nothing. */
export function shorteningOfRun(sqlite: DatabaseSync, runId: string): ChatShortening | null {
  const row = sqlite
    .prepare(
      `SELECT ${COLUMNS}, s.job_id AS jobId, 0 AS inGoal, s.message_id AS messageId, s.text_place AS textAt
       FROM coding_shortenings s WHERE s.run_id = ? ORDER BY s.rowid DESC LIMIT 1`,
    )
    .get(runId)
  return row ? ShorteningRow.parse(row) : null
}
export function shorteningSummary(sqlite: DatabaseSync, id: string): string | null {
  const row = sqlite.prepare('SELECT summary FROM coding_shortenings WHERE id = ?').get(id)
  return row?.['summary'] == null ? null : String(row['summary'])
}
/** Changes with everything the meter shows. */
export function sizeStamp(sqlite: DatabaseSync, chat: ChatOfAgent): string {
  const its = chatAtWork(sqlite, chat)
  return `${its.jobId}:${JSON.stringify(chatSize(sqlite, its))}`
}
