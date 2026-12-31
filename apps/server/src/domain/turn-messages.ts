import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { agentAdmits } from './agent-lifecycle.ts'
import { createBrief } from './brief-links.ts'
import { isCodingId } from '../engines/engine-of.ts'
import { MessageRunSchema, reserveMessageRun, type MessageRun } from './message-runs-turns.ts'
import { turnFolder } from './turn-folder.ts'

// Which of the person's messages a turn answers (RT.U3-17). What they write while an agent works waits as one turn of that
// agent, however many messages it is, and is read in the order it was written.

/** SQL: the message `message` is one that the turn `turn` (an alias of message_runs) answers. */
export const ANSWERS = (turn: string, message: string): string =>
  `(${turn}.parent_message_id = ${message} OR EXISTS (SELECT 1 FROM turn_messages g
     WHERE g.turn_id = ${turn}.turn_id AND g.message_id = ${message}))`

/**
 * SQL: the turn `t` was told what the turn `first` was, both aliases of message_runs. A retry is, with what `first` read later put behind it
 * (`toldAgain`); one that asks for another answer has another `input`, and is told the chat anew.
 */
export const TOLD_THE_SAME = (first: string, t: string): string =>
  `(${first}.admission_input = ${t}.admission_input OR (${first}.input = ${t}.input
     AND substr(${t}.admission_input, 1, length(${first}.admission_input)) = ${first}.admission_input))`

const RowsSchema = z.array(z.object({ message_id: z.string(), input: z.string() }))
const rowsOf = (sqlite: DatabaseSync, turnId: string) =>
  RowsSchema.parse(
    sqlite
      .prepare('SELECT message_id, input FROM turn_messages WHERE turn_id = ? ORDER BY rowid')
      .all(turnId),
  )

export function messagesOf(
  sqlite: DatabaseSync,
  turn: Pick<MessageRun, 'turn_id' | 'parent_message_id'>,
): string[] {
  const rows = rowsOf(sqlite, turn.turn_id)
  return rows.length ? rows.map((row) => row.message_id) : [turn.parent_message_id]
}

/** What the turn is told to do: every message it answers, one after the other. */
export function instructionOf(
  sqlite: DatabaseSync,
  turn: Pick<MessageRun, 'turn_id' | 'input'>,
): string {
  const rows = rowsOf(sqlite, turn.turn_id)
  // The turn's own input stands for its first message: a retry may have added to it.
  return [turn.input, ...rows.slice(1).map((row) => row.input)].join('\n\n')
}

type Ask = Parameters<typeof reserveMessageRun>[1]
/** Where the agent would work for this message; the same text for the same folder. */
export function placeOf(
  sqlite: DatabaseSync,
  { agentId, roomId }: Pick<Ask, 'agentId' | 'roomId'>,
  messageId: string,
): string | null {
  if (!isCodingId(sqlite, agentId)) return null
  const folder = turnFolder(sqlite, { agentId, roomId, messageId })
  return 'left' in folder ? folder.left : folder.path
}
const add = (sqlite: DatabaseSync, turnId: string, messageId: string, input: string) =>
  sqlite
    .prepare('INSERT INTO turn_messages (turn_id, message_id, input) VALUES (?, ?, ?)')
    .run(turnId, messageId, input)

/**
 * Gives a message of the person to an agent: into the turn that already waits for it, else as a turn of its own. Only the
 * newest waiting turn may take it, or a later message would be read before an earlier one; and only one that is of the same
 * kind and hasn't been given its input. Returns whether a turn was made.
 */
export function giveMessage(sqlite: DatabaseSync, ask: Ask, now: string): boolean {
  const newest = sqlite
    .prepare(
      `SELECT t.* FROM message_runs t JOIN messages m ON m.id = ?
       WHERE t.job_id = m.job_id AND t.room_id = ? AND t.agent_id = ? AND t.state = 'pending' AND t.hop = 0
         AND t.purpose IS NULL ORDER BY t.created_at DESC, t.rowid DESC LIMIT 1`,
    )
    .get(ask.parentMessageId, ask.roomId, ask.agentId)
  const turn = newest === undefined ? null : MessageRunSchema.parse(newest)
  const takes =
    turn !== null &&
    turn.admission_input === null &&
    turn.alternative_of === null &&
    turn.plan_first === 0 &&
    !ask.planFirst &&
    turn.model === (ask.model ?? null) &&
    turn.provider === (ask.provider ?? null) &&
    rowsOf(sqlite, turn.turn_id).length > 0 &&
    // One turn works in one folder.
    placeOf(sqlite, ask, turn.parent_message_id) === placeOf(sqlite, ask, ask.parentMessageId) &&
    // A request the person paused waits for them; what they write now doesn't.
    sqlite
      .prepare('SELECT 1 FROM briefs WHERE id = ? AND paused_at IS NOT NULL')
      .get(turn.chain_id) === undefined
  if (takes) add(sqlite, turn.turn_id, ask.parentMessageId, ask.input)
  else {
    const turnId = reserveMessageRun(sqlite, ask, now).slice('reply:'.length)
    add(sqlite, turnId, ask.parentMessageId, ask.input)
  }
  return !takes
}

/** What a turn read while it was at work, in that order: its first input doesn't say it. Without what was deleted since. */
const toldLate = (sqlite: DatabaseSync, turnId: string, marks: readonly number[]): string =>
  sqlite
    .prepare(
      `SELECT g.input FROM turn_messages g JOIN messages m ON m.id = g.message_id AND m.deleted_at IS NULL
       WHERE g.turn_id = ? AND g.read_late IN (SELECT value FROM json_each(?)) ORDER BY g.rowid`,
    )
    .all(turnId, JSON.stringify(marks))
    .map((row) => `\n\n${String(row['input'])}`)
    .join('')

/**
 * What a further attempt of the turn is told, from its first input. That of a second attempt says already, at its end, what the first one read
 * in the middle (`read_late` 2): that is told anew, so that one that was deleted meanwhile goes.
 */
export function toldAgain(sqlite: DatabaseSync, turnId: string, admission: string): string {
  const said = sqlite
    .prepare('SELECT input FROM turn_messages WHERE turn_id = ? AND read_late = 2 ORDER BY rowid')
    .all(turnId)
    .map((row) => `\n\n${String(row['input'])}`)
    .join('')
  return admission.endsWith(said)
    ? admission.slice(0, admission.length - said.length) + toldLate(sqlite, turnId, [1, 2])
    : admission + toldLate(sqlite, turnId, [1])
}

/** A further attempt of a turn answers the same messages, without one that was deleted since. */
export function copyMessages(sqlite: DatabaseSync, from: string, to: string): void {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO turn_messages (turn_id, message_id, input, read_late)
       SELECT ?, g.message_id, g.input, iif(g.read_late IS NULL, NULL, 2) FROM turn_messages g JOIN messages m ON m.id = g.message_id AND m.deleted_at IS NULL
       WHERE g.turn_id = ? ORDER BY g.rowid`,
    )
    .run(to, from)
}

/** What a turn was to answer besides the message `without` gets a turn of its own, at the same place in the line. */
export function giveAgain(
  sqlite: DatabaseSync,
  turn: MessageRun,
  rows: readonly { messageId: string; input: string }[],
  without: string,
  now: string,
): DomainEventDraft[] {
  const [first] = rows
  if (!first || !agentAdmits(sqlite, turn.agent_id)) return []
  const again = reserveMessageRun(
    sqlite,
    {
      ...{ parentMessageId: first.messageId, chainId: first.messageId, input: first.input },
      ...{ roomId: turn.room_id, agentId: turn.agent_id, hop: 0, agents: turn.agents },
      ...(turn.model ? { model: turn.model } : {}),
      ...(turn.provider ? { provider: turn.provider } : {}),
      retryNonce: `without:${without}`,
    },
    turn.created_at,
  ).slice('reply:'.length)
  for (const row of rows) add(sqlite, again, row.messageId, row.input)
  return createBrief(sqlite, { id: first.messageId, roomId: turn.room_id, text: first.input }, now)
}

/**
 * A message is taken back or written anew: the turns that wait to answer it end. What else such a turn was to answer gets a turn of its own, at
 * the same place in the line.
 */
export function takeBack(sqlite: DatabaseSync, messageId: string, now: string): DomainEventDraft[] {
  const drafts: DomainEventDraft[] = []
  const waiting = z.array(MessageRunSchema).parse(
    sqlite
      .prepare(
        `SELECT t.* FROM message_runs t WHERE t.state = 'pending' AND (t.chain_id = ?1 OR t.parent_message_id = ?1
             OR t.turn_id IN (SELECT turn_id FROM turn_messages WHERE message_id = ?1))`,
      )
      .all(messageId),
  )
  for (const turn of waiting) {
    sqlite.prepare("UPDATE message_runs SET state = 'failed' WHERE turn_id = ?").run(turn.turn_id)
    if (turn.hop !== 0) continue
    const rows = rowsOf(sqlite, turn.turn_id)
      .filter((row) => row.message_id !== messageId)
      .map((row) => ({ messageId: row.message_id, input: row.input }))
    drafts.push(...giveAgain(sqlite, turn, rows, messageId, now))
  }
  return drafts
}
