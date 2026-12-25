import {
  fitsFields,
  oneTimeYes,
  type Approval,
  type ApprovalChoice,
  type ListAnswer,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { trackApproval } from './approval-store.ts'
import { mutate } from './approval-writes.ts'

// The list on a card of a connector's tool (RT.R3-31): the person's ticks and answer, and the end of what waited.
// `approval-list-view.ts` reads it for the card, the gate writes the rest.

/** Tells every card that its list changed. `work` gives the ids of those it changed. */
export const changeLists = (
  sqlite: DatabaseSync,
  at: string,
  work: () => readonly string[],
): DomainEventDraft[] =>
  mutate(sqlite, at, {}, () => {
    for (const id of work()) trackApproval(sqlite, id, 1)
  })

const NOT_TICKED = 'Tick what may be done, or refuse the whole list.'
const invalid = (words: string) => new HttpError(400, 'validation_error', words)

/**
 * What the person pressed, in the transaction that takes the decision and before it: the database takes a tick only while the
 * card waits. Without a list there is nothing to tick, and saying so is an error.
 */
export function pressList(
  sqlite: DatabaseSync,
  current: Pick<Approval, 'id' | 'list'>,
  choice: ApprovalChoice,
  { ticked, next, answer, remember }: ListAnswer,
): void {
  const { id, list } = current
  if (!list) {
    if (ticked || next || answer || remember) throw invalid('This card has no list.')
    return
  }
  // A "no" is one for all of it, whatever was ticked before.
  if (choice === 'deny') return
  const listed = list.calls.filter((call) => call.listed)
  // A call that was cut off while its server's question waited: a tick at it says nothing any more.
  const open = listed.filter((call) => call.state === 'waiting')
  // Only a place that draws the calls says which it means. Any other would allow what nobody saw there: several calls, or a
  // subject and a sender that may answer the server's question as well (decision 228).
  if (!ticked && (listed.length > 1 || listed.some(({ names }) => names.length > 0)))
    throw invalid(NOT_TICKED)
  const wanted = ticked ?? open.map((call) => call.n)
  if (wanted.some((n) => !listed.some((call) => call.n === n))) throw invalid(NOT_TICKED)
  const yes = new Set(wanted.filter((n) => open.some((call) => call.n === n)))
  if (yes.size === 0) throw invalid(NOT_TICKED)
  // It would cover the very calls that were left out, the next time the agent asks for them.
  if (choice === 'session' && yes.size < open.length)
    throw invalid('“Always for this job” is only for a list with every tick.')
  if (list.asks === 'server' && !(answer && fitsFields(list.fields, answer)))
    throw invalid('Answer the question as it is asked, or refuse it.')
  if (list.asks === 'score' && answer) throw invalid('This card has no question to answer.')
  // Both have one key at most: a yes for once is one choice.
  const forGood = oneTimeYes(list.fields)
  if (remember && !(list.remember && answer && JSON.stringify(forGood) === JSON.stringify(answer)))
    throw invalid('Only a yes for this once can answer the same question later.')
  if (next && (list.next === null || choice !== 'once'))
    throw invalid('That choice isn’t offered for this approval.')
  const tick = sqlite.prepare(
    'UPDATE approval_list_calls SET ticked = ?, state = ? WHERE approval_id = ? AND n = ? AND ticked IS NULL',
  )
  for (const { n } of open) tick.run(yes.has(n) ? 1 : 0, yes.has(n) ? 'waiting' : 'left_out', id, n)
  if (answer)
    sqlite
      .prepare('UPDATE approval_lists SET answer = ?, remember = ? WHERE approval_id = ?')
      .run(JSON.stringify(answer), remember ? 1 : 0, id)
  if (next)
    sqlite.prepare('UPDATE approval_lists SET next_left = next_max WHERE approval_id = ?').run(id)
}

const IdsSchema = z
  .array(z.object({ id: z.string() }))
  .transform((rows) => rows.map(({ id }) => id))
/** The run is over: nothing more of its lists starts, and what was allowed for later ends. For the caller's `mutate`. */
export function endLists(sqlite: DatabaseSync, runId: string): void {
  sqlite
    .prepare('UPDATE approval_lists SET next_left = 0 WHERE run_id = ? AND next_left > 0')
    .run(runId)
  const ended = sqlite
    .prepare(
      `UPDATE approval_list_calls SET
         state = CASE state WHEN 'running' THEN 'unknown' ELSE 'failed' END,
         note = CASE state WHEN 'running' THEN 'It was cut off, so nobody knows whether this was done.' ELSE 'The answer ended before this was started.' END
       WHERE state IN ('waiting', 'running') AND approval_id IN
         (SELECT l.approval_id FROM approval_lists l JOIN approvals a ON a.id = l.approval_id
          WHERE l.run_id = ? AND a.status = 'approved')
       RETURNING approval_id AS id`,
    )
    .all(runId)
  for (const id of new Set(IdsSchema.parse(ended))) trackApproval(sqlite, id, 1)
}
