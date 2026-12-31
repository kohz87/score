import type { MessagePart } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { redact } from '../redact.ts'
import { moveShortenings } from './coding-context.ts'
import { activityParts, toolsSummary } from './message-runs-cards.ts'
import { flushHeld, holdAgain } from './message-runs-stream.ts'
import type { MessageRun } from './message-runs-turns.ts'
import { stepsOf } from './reply-parts.ts'
import { messageFromRow, storeMessage, updateMessage } from './rooms-messages.ts'

const later = (at: string): string => new Date(Date.parse(at) + 1).toISOString()

/** The tools of a run in a range of its steps. */
export function toolsIn(sqlite: DatabaseSync, runId: string, messageId: string): string[] {
  const { after, until } = stepsOf(sqlite, messageId)
  return sqlite
    .prepare('SELECT tool FROM tool_calls WHERE run_id = ? AND seq > ? AND seq <= ? ORDER BY seq')
    .all(runId, after, until)
    .map((row) => String(row['tool']))
}

/**
 * The program has read a message of the person: what it writes from now on stands below it, in a new message of the same turn. The one so
 * far ends as it is. One with nothing in it goes, so that no empty message stays behind; and when nothing was written since the last
 * of the person's messages, the reply stands below all of them already. In the caller's transaction, after the read message was given to
 * the turn. Every record of the program was stored before, and its text comes in whole blocks, so this never cuts one.
 */
export function goOnBelow(sqlite: DatabaseSync, at: MessageRun, now: string): DomainEventDraft[] {
  if (at.run_id === null || at.purpose || at.orchestration_attempt_id) return []
  const read = () =>
    sqlite
      .prepare('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL AND streaming = 1')
      .get(at.message_id)
  if (read() === undefined) return []
  const drafts = flushHeld(sqlite, at, now)
  const message = messageFromRow(read())
  const activity = activityParts(sqlite, at.run_id, stepsOf(sqlite, message.id))
  // Redacted once more as a whole, as at the end of a turn.
  const texts = message.parts.map((part) =>
    part.kind === 'text' ? { ...part, text: redact(part.text) } : part,
  )
  const isEmpty =
    activity.parts.length === 0 &&
    texts.every((part) => part.kind === 'text' && part.text.trim() === '')
  const asked = sqlite
    .prepare(
      `SELECT max(m.created_at) AS at FROM turn_messages g JOIN messages m ON m.id = g.message_id
       WHERE g.turn_id = ? AND m.deleted_at IS NULL`,
    )
    .get(at.turn_id)?.['at']
  const lastAsked = typeof asked === 'string' ? asked : message.createdAt
  if (isEmpty && message.createdAt > lastAsked) {
    holdAgain(sqlite, at)
    return drafts
  }

  const old = sqlite.prepare('SELECT n FROM reply_parts WHERE message_id = ?').get(message.id)
  const n = old === undefined ? 1 : Number(old['n'])
  if (isEmpty) {
    sqlite
      .prepare(
        'UPDATE messages SET streaming = 0, deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?',
      )
      .run(now, now, message.id)
    drafts.push({
      type: 'message.deleted',
      data: { roomId: at.room_id, messageId: message.id },
    })
  } else {
    const summary = toolsSummary(toolsIn(sqlite, at.run_id, message.id))
    const parts: MessagePart[] = [
      ...activity.parts,
      ...texts,
      ...(summary && activity.overflow
        ? [{ kind: 'tools' as const, summary, runId: at.run_id }]
        : []),
    ]
    // Retry is offered on the newest part, for the whole turn.
    sqlite
      .prepare(
        `UPDATE messages SET parts = ?, goes_on = 1,
           reply_kind = CASE WHEN reply_kind IS NULL THEN NULL ELSE 'handoff' END WHERE id = ?`,
      )
      .run(JSON.stringify(parts), message.id)
    drafts.push(...updateMessage(sqlite, at.room_id, message.id, null, now))
  }
  // Also of one that went: a page that hasn't heard of it can still ask for a Stop there.
  if (old === undefined)
    sqlite
      .prepare('INSERT INTO reply_parts (message_id, turn_id, n) VALUES (?, ?, 1)')
      .run(message.id, at.turn_id)

  const id = `reply:${at.turn_id}:${n + 1}`
  // First, for the new message takes its model and its kind from the turn.
  sqlite
    .prepare('UPDATE message_runs SET message_id = ?, alternative_of = ? WHERE turn_id = ?')
    .run(id, (isEmpty && message.alternativeOf) || null, at.turn_id)
  holdAgain(sqlite, at)
  // The turn's place in the picture of its request.
  sqlite
    .prepare('UPDATE brief_blocks SET node_id = ? WHERE brief_id = ? AND node_id = ?')
    .run(`turn:${id}`, at.chain_id, `turn:${message.id}`)
  // Messages stand in the order of their times. Two can share one, and a clock can be set back.
  const createdAt = [now, later(lastAsked), later(message.createdAt)].reduce((a, b) => (a > b ? a : b)) // prettier-ignore
  drafts.push(
    ...storeMessage(
      sqlite,
      {
        ...{
          id,
          roomId: message.roomId,
          author: message.author,
          to: [],
          parts: [],
          beganAbove: true,
        },
        ...{ refs: message.refs, streaming: true, createdAt, progressAt: now },
        ...(message.quietSince ? { quietSince: message.quietSince } : {}),
        ...(message.jobId ? { jobId: message.jobId } : {}),
        // One with nothing in it was no version of anything yet: this one is.
        ...(isEmpty && message.alternativeOf ? { alternativeOf: message.alternativeOf } : {}),
      },
      now,
    ),
  )
  sqlite
    .prepare('UPDATE messages SET quiet_since = ?, began_above = 1 WHERE id = ?')
    .run(message.quietSince ?? null, id)
  sqlite
    .prepare(
      `INSERT INTO reply_parts (message_id, turn_id, n, after_seq)
       VALUES (?1, ?2, ?3, max(0, (SELECT coalesce(max(seq), 0) FROM tool_calls WHERE run_id = ?4),
         (SELECT coalesce(max(seq), 0) FROM run_thinking WHERE run_id = ?4)))`,
    )
    .run(id, at.turn_id, n + 1, at.run_id)
  // Its chat was shortened before the first word: the line stands above the first words that follow.
  if (isEmpty) drafts.push(...moveShortenings(sqlite, message.id, id))
  return drafts
}
