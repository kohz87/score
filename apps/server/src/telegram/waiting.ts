import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ApprovalReadOptions } from '../domain/approval-store.ts'
import { redact } from '../redact.ts'
import { closeCards, openCards, putCard, readApproval, takeCardBack } from './cards.ts'
import { FROM_TELEGRAM } from './chains.ts'
import { chatName, nameOf } from './names.ts'
import { putOutbox, type Place } from './outbox.ts'
import { setApprovals, type Bot } from './store.ts'

// What waits for the person, and what is done (RT.U5-2, 4 and 5). A line names the kind and the chat and nothing of what is
// asked; only an approval may stand there whole, and only when the person turned that on.

const RowSchema = z.object({
  id: z.string(),
  origin: z.string(),
  agent_id: z.string().nullable(),
  room_id: z.string().nullable(),
  job_id: z.string().nullable(),
  mine: z.number(),
  what: z.enum(['approval', 'question', 'pause', 'code', 'blocked', 'done']),
  title: z.string().nullable(),
})
type Row = z.infer<typeof RowSchema>

/** `?1`: since when. What waits in a chain that began in Telegram is always told, or its answer would just not come. */
export const WAITS = `
  SELECT x.id, x.what || ':' || x.id AS origin, x.agent_id, x.what, NULL AS title,
    t.room_id, t.job_id, t.turn_id IS NOT NULL AND ${FROM_TELEGRAM('t')} AS mine
  FROM (SELECT id, 'approval' AS what, profile AS agent_id, run_id, created_at FROM approvals
          WHERE phase = 'human_pending' AND visible = 1
        UNION ALL SELECT id, 'question', profile, run_id, created_at FROM agent_questions WHERE status = 'pending') x
  LEFT JOIN message_runs t ON t.run_id = x.run_id
  WHERE x.created_at >= ?1
  UNION ALL
  SELECT e.id, 'pause:' || e.id || ':' || e.updated_at, e.to_agent_id, 'pause', NULL, j.room_id, j.id,
    EXISTS (SELECT 1 FROM telegram_asked a WHERE a.job_id = j.id AND a.at <= e.updated_at)
  FROM exchanges e JOIN jobs j ON j.id = e.job_id
  WHERE e.state IN ('paused_budget', 'waiting_on_you') AND j.deleted_at IS NULL AND e.updated_at >= ?1
  UNION ALL
  SELECT id, 'code:' || id, NULL, 'code', NULL, NULL, NULL, 0 FROM code_asks WHERE state = 'open' AND created_at >= ?1
  UNION ALL
  SELECT id, status || ':' || id || ':' || coalesce(completed_at, revision), assignee, status,
    CASE status WHEN 'done' THEN title END, room_id, NULL, 0
  FROM score_tasks WHERE status IN ('blocked', 'done') AND updated_at >= ?1`

const SAID: Record<Row['what'], (who: string) => string> = {
  approval: (who) => `${who} waits for your approval`,
  question: (who) => `${who} asks you something`,
  pause: (who) => `${who} is paused and waits for you`,
  code: () => 'Code waits for your approval',
  blocked: (who) => `A task of ${who} waits for you`,
  done: (who) => `${who} is done with a task`,
}

/** Whether this kind is to be told with this setting. Who answers approvals there gets them all. */
const wanted = (
  { send, approvals }: Pick<Bot, 'send' | 'approvals'>,
  { what, mine }: Pick<Row, 'what' | 'mine'>,
) => {
  if (what === 'done') return send === 'done'
  return mine === 1 || send !== 'answers' || (approvals && what === 'approval')
}

export const lineOf = (sqlite: DatabaseSync, row: Row): string => {
  const chat = row.room_id === null ? '' : ` in ${chatName(sqlite, row.room_id)}`
  // Only of one that is done, which the person asked to hear of.
  const title = row.title === null ? '' : `: ${row.title}`
  return redact(`${SAID[row.what](nameOf(sqlite, row.agent_id))}${chat}${title}.`).slice(0, 1000)
}

export const waitingRows = (sqlite: DatabaseSync, since: string): Row[] =>
  z.array(RowSchema).parse(sqlite.prepare(WAITS).all(since))

/** What stands in Telegram for something that can't be answered there. */
export const plainLine = (sqlite: DatabaseSync, row: Row): string =>
  // Doing the next thing after a task is a matter of Score's pages.
  lineOf(sqlite, row) + (row.what === 'done' ? '' : ' Open Score to answer.')

/** Puts what waits or is done, and wasn't told, into the outbox; and how a question that stands there ended. */
export function lookForWaiting(
  sqlite: DatabaseSync,
  bot: Bot,
  options: ApprovalReadOptions & { now: number },
): boolean {
  const at = new Date(options.now).toISOString()
  let told = false
  const rows = waitingRows(sqlite, bot.sendSince).filter((row) => wanted(bot, row))
  for (const row of rows) {
    if (sqlite.prepare('SELECT 1 FROM telegram_outbox WHERE origin = ?').get(row.origin)) continue
    const place: Place | null =
      row.room_id === null ? null : { roomId: row.room_id, jobId: row.job_id }
    told = true
    const approval = row.what === 'approval' && bot.approvals && readApproval(sqlite, row.id, options) // prettier-ignore
    if (approval && approval.actionable && putCard(sqlite, bot, approval, place, at)) continue
    putOutbox(
      sqlite,
      { origin: row.origin, body: { kind: 'text', text: plainLine(sqlite, row) }, place },
      at,
    )
  }
  return closeCards(sqlite, options, at) || told
}

/**
 * Whether questions are answered there. Off means that no question stands there any more: a card that waits to be sent becomes
 * the plain line, and one that was sent is written over with it, as far as Telegram lets that happen.
 */
export function switchApprovals(sqlite: DatabaseSync, on: boolean, now: string): void {
  setApprovals(sqlite, on)
  if (on) return
  const waits = new Map(waitingRows(sqlite, '').map((row) => [row.origin, row]))
  for (const card of openCards(sqlite)) {
    const row = waits.get(card.origin)
    takeCardBack(sqlite, card, row ? plainLine(sqlite, row) : 'This is answered in Score.', now)
  }
}
