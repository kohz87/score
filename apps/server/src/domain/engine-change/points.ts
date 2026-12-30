import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../../redact.ts'
import { guestOf, OF_THIS_GOAL } from '../goals/work/guest.ts'
import { defaultJobId, usesRoomSession } from '../job-sessions.ts'
import { HAS_GOAL, HAS_SUMMARY } from '../message-reads.ts'
import type { MessageRun } from '../message-runs-turns.ts'
import { agentText } from '../message-text.ts'
import { messageFromRow } from '../rooms-messages.ts'

// Where in each chat an agent changed its engine (RT-runtime.md 2.3), and what follows from it. No engine reads another one's
// session, so everything up to that message is unknown to the agent now. "Up to" goes by the order the messages were stored
// in: two can have the same time.

export const BEHIND_CHANGE = 'This part of the chat was written on another engine.'
/** How the recap begins. It is also how a turn that carried one is known, so nothing else has to be remembered. */
const HEAD = '[Score] Earlier in this chat, shortened. You worked on another engine then:'
/** Whether a turn's input tells of the time before a change. */
export const hasRecap = (input: string): boolean => input.includes(HEAD)
const RECAP_CHARS = 2000
const LINE_CHARS = 280
const FIRST = 2
const LAST = 6

const PointSchema = z.object({ at: z.int() })

/** The place of the last message before the change; null when the agent has always had its engine here. */
function changedAfter(sqlite: DatabaseSync, roomId: string, agentId: string): number | null {
  const row = sqlite
    .prepare(
      `SELECT m.rowid AS at FROM engine_changes c JOIN messages m ON m.id = c.after_message_id
       WHERE c.room_id = ? AND c.agent_id = ?`,
    )
    .get(roomId, agentId)
  return row === undefined ? null : PointSchema.parse(row).at
}

/** Whether the message was there before the agent got the engine it has now. */
export function isBehindChange(
  sqlite: DatabaseSync,
  { roomId, agentId, messageId }: { roomId: string; agentId: string; messageId: string },
): boolean {
  const at = changedAfter(sqlite, roomId, agentId)
  return (
    at !== null &&
    sqlite.prepare('SELECT 1 FROM messages WHERE id = ? AND rowid <= ?').get(messageId, at) !==
      undefined
  )
}

/** The engine the agent had when the message was there already, before the last change in this chat; null: the one it has now. */
export function engineBefore(
  sqlite: DatabaseSync,
  place: { roomId: string; agentId: string; messageId: string },
): string | null {
  if (!isBehindChange(sqlite, place)) return null
  const row = sqlite
    .prepare('SELECT from_engine FROM engine_changes WHERE room_id = ? AND agent_id = ?')
    .get(place.roomId, place.agentId)
  return row === undefined ? null : String(row['from_engine'])
}

/** Remembers the change in every chat the agent has taken part in, a turn that was refused included (AP-12), or was to go on with a session from outside. */
export function markChange(
  sqlite: DatabaseSync,
  change: { agentId: string; from: string; to: string },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO engine_changes (room_id, agent_id, after_message_id, from_engine, to_engine, changed_at)
       SELECT r.id, ?1, (SELECT id FROM messages WHERE room_id = r.id ORDER BY rowid DESC LIMIT 1), ?2, ?3, ?4 FROM rooms r
       WHERE EXISTS (SELECT 1 FROM messages WHERE room_id = r.id)
         AND (EXISTS (SELECT 1 FROM message_runs WHERE room_id = r.id AND agent_id = ?1 AND (run_id IS NOT NULL OR state = 'failed'))
              OR EXISTS (SELECT 1 FROM room_sessions WHERE room_id = r.id AND agent_id = ?1 AND mode = 'same_session'))
       ON CONFLICT (room_id, agent_id) DO UPDATE SET after_message_id = excluded.after_message_id,
         from_engine = excluded.from_engine, to_engine = excluded.to_engine, changed_at = excluded.changed_at`,
    )
    .run(change.agentId, change.from, change.to, now)
}

/**
 * What the agent's turn is told of the time before the change, or null. Every job is a conversation with a session of its
 * own, so each gets it once. It counts as given when a turn that carried it left something the agent remembers: a turn that
 * never started doesn't, nor does one of Score's own runtime without a reply (its transcript leaves that one out), nor one
 * that was rewound.
 */
export function changeRecap(
  sqlite: DatabaseSync,
  turn: Pick<MessageRun, 'room_id' | 'agent_id' | 'job_id' | 'parent_message_id' | 'purpose'>,
): string | null {
  const at = changedAfter(sqlite, turn.room_id, turn.agent_id)
  const jobId = turn.job_id ?? defaultJobId(sqlite, turn.room_id)
  if (at === null || turn.purpose || !jobId) return null
  const tookPart = sqlite
    .prepare(
      `SELECT 1 FROM message_runs t JOIN messages m ON m.id = t.message_id
       WHERE t.job_id = ? AND t.agent_id = ? AND t.run_id IS NOT NULL AND m.rowid <= ? LIMIT 1`,
    )
    .get(jobId, turn.agent_id, at)
  const continued = () =>
    usesRoomSession(sqlite, jobId) &&
    sqlite
      .prepare('SELECT 1 FROM room_sessions WHERE room_id = ? AND agent_id = ?')
      .get(turn.room_id, turn.agent_id)
  if (!tookPart && !continued()) return null
  const given = sqlite
    .prepare(
      `SELECT 1 FROM message_runs t JOIN messages m ON m.id = t.message_id JOIN runs r ON r.id = t.run_id
       WHERE t.job_id = ?1 AND t.agent_id = ?2 AND m.rowid > ?3 AND m.deleted_at IS NULL
         AND instr(t.admission_input, ?4) > 0
         AND (t.state = 'active'
              OR (t.state = 'completed' AND NOT (r.runtime = 'score' AND r.output IS NULL))
              OR EXISTS (SELECT 1 FROM coding_sessions WHERE job_id = ?1 AND agent_id = ?2)) LIMIT 1`,
    )
    .get(jobId, turn.agent_id, at, HEAD)
  if (given) return null

  const visible = `FROM messages WHERE job_id = ? AND rowid <= ? AND deleted_at IS NULL AND streaming = 0 AND id != ?
    AND NOT (${HAS_SUMMARY}) AND NOT ${HAS_GOAL} AND ${OF_THIS_GOAL}`
  const guest = guestOf(sqlite, turn)
  const args = [jobId, at, turn.parent_message_id, guest, guest, guest]
  const { n } = z
    .object({ n: z.int() })
    .parse(sqlite.prepare(`SELECT count(*) AS n ${visible}`).get(...args))
  if (n === 0) return null
  const read = (order: 'ASC' | 'DESC', limit: number) =>
    sqlite
      .prepare(`SELECT * ${visible} ORDER BY created_at ${order}, id ${order} LIMIT ?`)
      .all(...args, limit)
      .map((row) => lineOf(messageFromRow(row)))
  const lines =
    n > FIRST + LAST
      ? [...read('ASC', FIRST), '…', ...read('DESC', LAST).reverse()]
      : read('ASC', FIRST + LAST)
  return `${HEAD}\n${redact(lines.join('\n')).slice(0, RECAP_CHARS).toWellFormed()}`
}

function lineOf(message: ReturnType<typeof messageFromRow>): string {
  // Redacted before it is cut: half a key would no longer look like one.
  const text = redact(agentText(message.parts)).replace(/\s+/g, ' ').trim()
  const short = text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS - 1)}…` : text
  return `${message.author.kind === 'you' ? 'you' : message.author.agentId}: ${short}`
}
