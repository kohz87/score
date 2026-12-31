import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { withFiles } from './attachment-input.ts'
import { createBrief } from './brief-links.ts'
import { emitBriefChange } from './brief-status.ts'
import { jobEvent } from './exchanges/store.ts'
import { MessageRunSchema, type MessageRun } from './message-runs-turns.ts'
import { goOnBelow } from './reply-split.ts'
import { giveAgain } from './turn-messages.ts'
import { folderNow, isInPlace, turnFiles } from './turn-pictures.ts'

// Messages that the person writes to an agent while it works (LW-2). Each stays in the turn that waits for it until the program
// has read it, and only then moves to the turn at work: so it is answered once, whatever becomes of the program.

const RowsSchema = z.array(z.object({ messageId: z.string(), input: z.string() }))
type Row = z.infer<typeof RowsSchema>[number]
export interface LiveMessage extends Row {
  /** What the program is told: the message as stored, then where its files are. */
  told: string
}

const turnOf = (sqlite: DatabaseSync, turnId: string): MessageRun | null => {
  const row = sqlite
    .prepare("SELECT * FROM message_runs WHERE turn_id = ? AND state = 'active'")
    .get(turnId)
  return row === undefined ? null : MessageRunSchema.parse(row)
}
/** The person's turns that wait for this agent in the same job, in the order they were written. */
const waitingFor = (sqlite: DatabaseSync, at: MessageRun): MessageRun[] =>
  z.array(MessageRunSchema).parse(
    sqlite
      .prepare(
        `SELECT * FROM message_runs WHERE state = 'pending' AND hop = 0 AND purpose IS NULL
           AND job_id = ? AND room_id = ? AND agent_id = ? ORDER BY created_at, rowid`,
      )
      .all(at.job_id ?? null, at.room_id, at.agent_id),
  )
const rowsOf = (sqlite: DatabaseSync, turnId: string): Row[] =>
  RowsSchema.parse(
    sqlite
      .prepare(
        'SELECT message_id AS messageId, input FROM turn_messages WHERE turn_id = ? ORDER BY rowid',
      )
      .all(turnId),
  )

/** What the turn at work may be told now, oldest first. */
export function liveMessages(sqlite: DatabaseSync, turnId: string): LiveMessage[] {
  const at = turnOf(sqlite, turnId)
  if (!at || at.plan_first === 1) return []
  const held = sqlite
    .prepare(
      `SELECT 1 FROM team_state WHERE paused_at IS NOT NULL
       UNION ALL SELECT 1 FROM agent_pauses WHERE agent_id = ?`,
    )
    .get(at.agent_id)
  if (held) return []
  // Where the program really is: its room can have got another folder since (AP-5).
  const { work_copy: here } = sqlite
    .prepare('SELECT work_copy FROM message_runs WHERE turn_id = ?')
    .get(turnId) as { work_copy: string | null }
  const found: LiveMessage[] = []
  for (const turn of waitingFor(sqlite, at)) {
    // A request that the person paused waits for them; what they wrote after it doesn't.
    const paused = sqlite
      .prepare('SELECT 1 FROM briefs WHERE id = ? AND paused_at IS NOT NULL')
      .get(turn.chain_id)
    if (paused) continue
    const rows = rowsOf(sqlite, turn.turn_id)
    const files = turnFiles(sqlite, turn.turn_id)
    const joins =
      rows.length > 0 &&
      turn.admission_input === null &&
      turn.alternative_of === null &&
      turn.plan_first === 0 &&
      turn.model === at.model &&
      turn.provider === at.provider &&
      here !== null &&
      folderNow(sqlite, turn) === here &&
      // One that has to be saved again is, as a turn of its own starts.
      files.every(isInPlace)
    // The one that can't join is a turn of its own, and what was written after it is read after it.
    if (!joins) break
    for (const row of rows) {
      // Each is told by itself, so its own words needn't be repeated.
      const its = files.filter((one) => one.messageId === row.messageId)
      found.push({ ...row, told: withFiles(row.input, its.map((one) => ({ ...one, words: null }))) }) // prettier-ignore
    }
  }
  return found
}

/** Whether it still waits for an agent: it wasn't read, taken back or written anew. */
export const stillWaits = (sqlite: DatabaseSync, { messageId, input }: Row): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM turn_messages g JOIN message_runs t ON t.turn_id = g.turn_id
       WHERE t.state = 'pending' AND g.message_id = ? AND g.input = ?`,
    )
    .get(messageId, input) !== undefined

/** The program has read it: the turn at work answers it, and none that waits. What it writes from now on stands below it. */
export function messageRead(
  sqlite: DatabaseSync,
  turnId: string,
  { messageId, input }: Row,
  now: string,
): DomainEventDraft[] {
  const at = turnOf(sqlite, turnId)
  if (!at) return []
  const from = waitingFor(sqlite, at).find((turn) =>
    rowsOf(sqlite, turn.turn_id).some((row) => row.messageId === messageId && row.input === input),
  )
  // Taken back meanwhile, or read already.
  if (!from) return []
  const add = sqlite.prepare(
    'INSERT OR IGNORE INTO turn_messages (turn_id, message_id, input, read_late) VALUES (?, ?, ?, ?)',
  )
  // Its own first message has to stand there as well: without rows a turn answers its parent only.
  if (rowsOf(sqlite, turnId).length === 0) add.run(turnId, at.parent_message_id, at.input, null)
  add.run(turnId, messageId, input, 1)
  const rest = rowsOf(sqlite, from.turn_id).filter((row) => row.messageId !== messageId)
  sqlite.prepare('DELETE FROM message_runs WHERE turn_id = ?').run(from.turn_id)
  return [
    ...goOnBelow(sqlite, at, now),
    ...(rest.length === 0 ? [] : giveAgain(sqlite, from, rest, messageId, now)),
    ...createBrief(sqlite, { id: messageId, roomId: at.room_id, text: input }, now),
    ...emitBriefChange(sqlite, from.chain_id),
    ...(at.job_id ? jobEvent(sqlite, at.job_id) : []),
  ]
}
