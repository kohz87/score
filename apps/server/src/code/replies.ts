import type { DatabaseSync } from 'node:sqlite'
import { MessagePartSchema, type StreamEvent } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { ACTIVE_RUN_STATUSES } from '../domain/brief-status.ts'
import { fitReply, saidReply, type SaidReply } from '../domain/said-reply.ts'
import type { DeepReadonly, Ingest } from '../hub/ingest.ts'

// What became of a message that Code sent to an agent (RT.U4-6): read from the runs which that message started, never from what
// a text looks like.

export const ANSWER_MAX_CHARS = 2_000

/** The person's own turns for one message, a Retry and another answer among them. `r` is the turn, `u` its run. */
export const oneReplyOf = (message: string, agent: string): string =>
  `FROM message_runs r LEFT JOIN runs u ON u.id = r.run_id LEFT JOIN messages m ON m.id = r.message_id
   WHERE r.chain_id = ${message} AND r.parent_message_id = ${message} AND r.agent_id = ${agent}
     AND r.hop = 0 AND r.purpose IS NULL AND r.from_agent_id IS NULL
     AND m.deleted_at IS NULL`

const Row = z.object({
  message_id: z.string(),
  state: z.enum(['pending', 'active', 'completed', 'failed']),
  status: z.string().nullable(),
  parts: z.string().nullable(),
})
export interface Reply {
  messageId: string
  state: 'asked' | 'reading' | 'answered' | 'failed'
  /** Of a finished answer: its words, without what is addressed to Score. */
  text: string
  /** The same for the line of a comment: the end of the answer whole, and what stands above it as far as there is room. */
  short: string
}

/** A coding agent hands work on with such a block. It isn't for people. */
const FOR_SCORE = /```score-action[^]*?(?:\n```|$)/g

function wordsOf(sqlite: DatabaseSync, messageId: string, stored: string | null): SaidReply {
  const parts = z.array(MessagePartSchema).parse(JSON.parse(stored ?? '[]'))
  const own = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n')
  const { last, above } = saidReply(sqlite, messageId, own)
  return { last: last.replace(FOR_SCORE, '').trim(), above: above.replace(FOR_SCORE, '').trim() }
}

/** The oldest first. */
export function repliesTo(sqlite: DatabaseSync, messageId: string, agentId: string): Reply[] {
  return sqlite
    .prepare(
      `SELECT r.message_id, r.state, u.status, m.parts ${oneReplyOf('?1', '?2')} ORDER BY r.created_at, r.rowid`,
    )
    .all(messageId, agentId)
    .map((found) => {
      const row = Row.parse(found)
      const answered = row.state === 'completed' && row.status === 'completed'
      const over = row.state === 'completed' || row.state === 'failed'
      // The words are stored a moment before the run is called done, or after: it is over when both are.
      const going = row.status !== null && ACTIVE_RUN_STATUSES.includes(row.status)
      const state =
        row.state === 'pending'
          ? 'asked'
          : answered
            ? 'answered'
            : over && !going
              ? 'failed'
              : 'reading'
      const said = answered ? wordsOf(sqlite, row.message_id, row.parts) : { last: '', above: '' }
      return {
        ...{ messageId: row.message_id, state },
        text: [said.above, said.last].filter(Boolean).join('\n\n'),
        short: fitReply({ ...said, last: shortAnswer(said.last) }, ANSWER_MAX_CHARS),
      }
    })
}

/** The start of a long answer; the rest is in the chat. */
export function shortAnswer(text: string): string {
  if (text.length <= ANSWER_MAX_CHARS) return text
  return `${text
    .slice(0, ANSWER_MAX_CHARS - 1)
    .toWellFormed()
    .replace(/\uFFFD$/, '')
    .trimEnd()}…`
}

/** The reply or the run that an event is about. */
function aboutOf(event: DeepReadonly<StreamEvent>): string | null {
  switch (event.type) {
    case 'message.created':
      return event.data.author.kind === 'agent' ? event.data.id : null
    case 'message.completed':
      return event.data.messageId
    case 'run.updated':
      return event.data.id
    default:
      return null
  }
}
const isOurs = (sqlite: DatabaseSync, id: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM message_runs r WHERE (r.message_id = ?1 OR r.run_id = ?1)
         AND (EXISTS (SELECT 1 FROM line_comments WHERE message_id = r.parent_message_id)
           OR EXISTS (SELECT 1 FROM code_reviews WHERE message_id = r.parent_message_id))`,
    )
    .get(id) !== undefined

export interface Follower {
  /** Once all that is known by now has been looked at. */
  idle(): Promise<void>
  close(): Promise<void>
}

/**
 * Calls `look` at the start, for what came while Score was off, and whenever a run that Code asked for goes on; one after the
 * other. It looks at everything that is open, so one that failed is made up for by the next.
 */
export function followReplies(deps: {
  db: ScoreDb
  ingest: Pick<Ingest, 'onCommitted'>
  look(): Promise<void>
  onError(this: void, error: unknown): void
}): Follower {
  const { db, ingest, look, onError } = deps
  let again = false
  let closed = false
  let flight: Promise<void> | undefined

  async function pass(): Promise<void> {
    while (again && !closed) {
      again = false
      await look().catch(onError)
    }
    // In the same step as the last question, so that nobody asks in between.
    flight = undefined
  }
  function start(): void {
    again = true
    flight ??= Promise.resolve().then(pass)
  }
  const quiet = ingest.onCommitted((events) => {
    const ours = events.some((event) => {
      const id = aboutOf(event)
      return id !== null && db.read((sqlite) => isOurs(sqlite, id))
    })
    if (ours) start()
  })
  start()
  return {
    async idle() {
      while (flight) await flight
    },
    async close() {
      closed = true
      quiet()
      await flight
    },
  }
}
