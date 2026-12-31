import { MessagePartSchema, type MessagePart } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'

// The parts of one reply (docs/DECISIONS.md, "A reply goes on below"). Once a program has read what the person wrote while it worked, it goes
// on in a message of its own below that. `message_runs.message_id` is the newest part, which is also where the turn is looked for;
// whoever holds the id of an older one, or needs the whole answer, asks here.

const PartsSchema = z.array(MessagePartSchema)

/** The message in which the reply that `messageId` is a part of goes on now, or ended. */
export function newestPart(sqlite: DatabaseSync, messageId: string): string {
  const row = sqlite
    .prepare(
      `SELECT t.message_id AS id FROM reply_parts p JOIN message_runs t ON t.turn_id = p.turn_id
       WHERE p.message_id = ?`,
    )
    .get(messageId)
  return row === undefined ? messageId : String(row['id'])
}

/** Which steps of its run a message shows: those after `after`, up to `until`. */
export interface StepRange {
  after: number
  until: number
}
export const EVERY: StepRange = { after: -1, until: Number.MAX_SAFE_INTEGER }
export function stepsOf(sqlite: DatabaseSync, messageId: string): StepRange {
  const row = sqlite
    .prepare(
      `SELECT p.n, p.after_seq AS after, (SELECT min(q.after_seq) FROM reply_parts q
         WHERE q.turn_id = p.turn_id AND q.n > p.n) AS until FROM reply_parts p WHERE p.message_id = ?`,
    )
    .get(messageId) as { n: number; after: number; until: number | null } | undefined
  if (!row) return EVERY
  return { after: row.n === 1 ? EVERY.after : row.after, until: row.until ?? EVERY.until }
}

/** The parts before the newest one that are still there, oldest first. */
export function olderParts(
  sqlite: DatabaseSync,
  messageId: string,
): { id: string; parts: MessagePart[] }[] {
  return sqlite
    .prepare(
      `SELECT m.id, m.parts FROM reply_parts p JOIN reply_parts q ON q.turn_id = p.turn_id AND q.n < p.n
       JOIN messages m ON m.id = q.message_id AND m.deleted_at IS NULL WHERE p.message_id = ? ORDER BY q.n`,
    )
    .all(messageId)
    .map((row) => ({
      id: String(row['id']),
      parts: PartsSchema.parse(JSON.parse(String(row['parts']))),
    }))
}

/** Whether the reply began in a message further up. */
export const isLaterPart = (sqlite: DatabaseSync, messageId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM reply_parts WHERE message_id = ? AND n > 1').get(messageId) !==
  undefined

/**
 * All that a finished reply says, for those who take it as the answer of its turn. `own`: the parts of its newest message. `question`:
 * only what was written after that message, when anything was.
 */
export function wholeReply(
  sqlite: DatabaseSync,
  messageId: string,
  own: readonly MessagePart[],
  question?: string,
): MessagePart[] {
  const since =
    question === undefined
      ? undefined
      : sqlite.prepare('SELECT created_at AS at FROM messages WHERE id = ?').get(question)?.['at']
  const at = sqlite.prepare('SELECT created_at >= ? AS later FROM messages WHERE id = ?')
  return [
    ...olderParts(sqlite, messageId)
      .filter(({ id }) => typeof since !== 'string' || at.get(since, id)?.['later'] === 1)
      .flatMap(({ parts }) => parts),
    ...own,
  ]
}

/** These messages were just hidden: a part before them that says it goes on below, and doesn't any more, stops saying so. */
export function endsAbove(sqlite: DatabaseSync, hidden: readonly string[]): DomainEventDraft[] {
  const before = sqlite.prepare(
    `UPDATE messages SET goes_on = NULL WHERE goes_on = 1 AND deleted_at IS NULL
       AND id IN (SELECT q.message_id FROM reply_parts p JOIN reply_parts q ON q.turn_id = p.turn_id AND q.n < p.n
         WHERE p.message_id = ? AND NOT EXISTS (SELECT 1 FROM reply_parts l JOIN messages m ON m.id = l.message_id
           WHERE l.turn_id = q.turn_id AND l.n > q.n AND m.deleted_at IS NULL))
     RETURNING id, room_id`,
  )
  return hidden.flatMap((id) =>
    before.all(id).map((row) => ({
      type: 'message.updated' as const,
      data: { roomId: String(row['room_id']), messageId: String(row['id']), goesOn: false },
    })),
  )
}
