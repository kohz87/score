import type { DatabaseSync } from 'node:sqlite'
import type { ApprovalReadOptions } from '../domain/approval-store.ts'
import {
  isOver,
  lineOf,
  waitingRows,
  waitingSql,
  type WaitingRow as Row,
} from '../domain/what-waits.ts'
import { closeCards, openCards, putCard, readApproval, takeCardBack } from './cards.ts'
import { FROM_TELEGRAM } from './chains.ts'
import { putOutbox, type Place } from './outbox.ts'
import { setApprovals, type Bot } from './store.ts'

// What waits for the person, and what is done (RT.U5-2, 4 and 5). A line names the kind and the chat and nothing of what is
// asked; only an approval may stand there whole, and only when the person turned that on.

/** `?1`: since when. What waits in a chain that began in Telegram is always told, or its answer would just not come. */
export const WAITS = waitingSql({
  turn: `t.turn_id IS NOT NULL AND ${FROM_TELEGRAM('t')}`,
  pause: `EXISTS (SELECT 1 FROM telegram_asked a WHERE a.job_id = j.id AND a.at <= e.updated_at)`,
})
const rowsOf = (sqlite: DatabaseSync, since: string) => waitingRows(sqlite, since, WAITS)

/** Whether this kind is to be told with this setting. Who answers approvals there gets them all. */
const wanted = (
  { send, approvals }: Pick<Bot, 'send' | 'approvals'>,
  { what, mine }: Pick<Row, 'what' | 'mine'>,
) => {
  if (isOver(what)) return send === 'done'
  return mine === 1 || send !== 'answers' || (approvals && what === 'approval')
}

/** What stands in Telegram for something that can't be answered there. */
export const plainLine = (sqlite: DatabaseSync, row: Row): string =>
  // Doing the next thing after a task is a matter of Score's pages.
  lineOf(sqlite, row) + (isOver(row.what) ? '' : ' Open Score to answer.')

/** Puts what waits or is done, and wasn't told, into the outbox; and how a question that stands there ended. */
export function lookForWaiting(
  sqlite: DatabaseSync,
  bot: Bot,
  options: ApprovalReadOptions & { now: number },
): boolean {
  const at = new Date(options.now).toISOString()
  let told = false
  const rows = rowsOf(sqlite, bot.sendSince).filter((row) => row.quiet === 0 && wanted(bot, row))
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
  const waits = new Map(rowsOf(sqlite, '').map((row) => [row.origin, row]))
  for (const card of openCards(sqlite)) {
    const row = waits.get(card.origin)
    takeCardBack(sqlite, card, row ? plainLine(sqlite, row) : 'This is answered in Score.', now)
  }
}
