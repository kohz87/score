import { MessagePartSchema, type HomeSent } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { wholeReply } from '../reply-parts.ts'
import { ANSWERS } from '../turn-messages.ts'
import { withoutSteps } from '../work-status/answer-text.ts'

// What the person wrote from Home to another agent. The message and its answer stand in that agent's own Direct chat; Home
// only notes which ones it sent, and shows both.

const SHOWN = 50

export function noteSent(sqlite: DatabaseSync, messageId: string, agentId: string, at: string) {
  sqlite
    .prepare('INSERT INTO home_sent (message_id, agent_id, at) VALUES (?, ?, ?)')
    .run(messageId, agentId, at)
}

const PartsSchema = z.array(MessagePartSchema)
const Parts = z.string().transform((text) => PartsSchema.parse(JSON.parse(text)))
const RowSchema = z.object({
  messageId: z.string(),
  agentId: z.string(),
  roomId: z.string(),
  at: z.string(),
  parts: Parts,
  /** Of the newest turn that answers it; null: there is none. */
  state: z.enum(['pending', 'active', 'completed', 'failed']).nullable(),
  answerId: z.string().nullable(),
  answer: Parts.nullable(),
})
const textOf = (parts: z.infer<typeof Parts>): string =>
  parts.flatMap((part) => (part.kind === 'text' && part.text ? [part.text] : [])).join('\n\n')

/** Oldest first. One whose message was deleted isn't there any more. */
export function sentFromHome(sqlite: DatabaseSync): HomeSent[] {
  const rows = z.array(RowSchema).parse(
    sqlite
      .prepare(
        `SELECT s.message_id AS messageId, s.agent_id AS agentId, m.room_id AS roomId, m.created_at AS at, m.parts,
                t.state, g.id AS answerId, g.parts AS answer
         FROM home_sent s JOIN messages m ON m.id = s.message_id AND m.deleted_at IS NULL
         LEFT JOIN message_runs t ON t.rowid = (SELECT max(t.rowid) FROM message_runs t WHERE t.agent_id = s.agent_id AND ${ANSWERS('t', 's.message_id')})
         LEFT JOIN messages g ON g.id = t.message_id AND g.deleted_at IS NULL
         ORDER BY s.at DESC, s.rowid DESC LIMIT ${SHOWN}`,
      )
      .all(),
  )
  return rows
    .map(({ parts, state, answerId, answer, ...row }): HomeSent => {
      const over = state === 'completed' || state === 'failed'
      const words =
        over && answerId && answer
          ? withoutSteps(
              sqlite,
              answerId,
              textOf(wholeReply(sqlite, answerId, answer, row.messageId)),
            )
          : ''
      return {
        ...row,
        text: textOf(parts),
        state:
          state === 'completed'
            ? 'answered'
            : state === 'active'
              ? 'working'
              : state === 'pending'
                ? 'waiting'
                : 'failed',
        answer: words === '' ? null : words,
      }
    })
    .reverse()
}
