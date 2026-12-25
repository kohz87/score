import type { DatabaseSync } from 'node:sqlite'
import type { Approval } from '@score/contract'
import { z } from 'zod'
import {
  approvalView,
  readApprovalRow,
  type ApprovalReadOptions,
} from '../domain/approval-store.ts'
import { approvalMessage, decidedText, type Asked } from './approval-text.ts'
import { nameOf } from '../domain/plain-names.ts'
import { changeOut, makeButton, putOutbox, type Place } from './outbox.ts'
import type { Bot } from './store.ts'
import { chatsOf } from './where.ts'

// The questions that stand in Telegram with buttons (RT.U5-2, 5): from the first one to how it ended.

/** An approval as it stands now. */
export function readApproval(
  sqlite: DatabaseSync,
  id: string,
  options: ApprovalReadOptions,
): Approval | null {
  const row = readApprovalRow(sqlite, id)
  return row?.visible ? approvalView(sqlite, row, options) : null
}

/** The question as it would stand there now, with who asks and where. */
export function askedNow(sqlite: DatabaseSync, approval: Approval): Asked | null {
  const agent = nameOf(sqlite, approval.agentId)
  const rooms = new Set(approval.refs.flatMap((ref) => (ref.kind === 'room' ? [ref.roomId] : [])))
  const chat = chatsOf(sqlite).find(({ roomId }) => rooms.has(roomId))
  const where = chat && (chat.agent && chat.name === agent ? 'its own chat' : chat.name)
  return approvalMessage(approval, agent, where ?? null)
}

/** False: it can't stand there. */
export function putCard(
  sqlite: DatabaseSync,
  bot: Bot,
  approval: Approval,
  place: Place | null,
  at: string,
): boolean {
  const asked = askedNow(sqlite, approval)
  const { id, expiresAt: until } = approval
  if (!asked || !bot.person || until === null) return false
  const button = { userId: bot.person.id, kind: 'approval', about: id, digest: asked.digest, endsAt: until } as const // prettier-ignore
  const buttons = [
    [{ text: 'Approve', data: makeButton(sqlite, { ...button, choice: 'once' }, at) }],
    [{ text: 'Don’t', data: makeButton(sqlite, { ...button, choice: 'deny' }, at) }],
  ]
  const { text, entities } = asked
  const body = { kind: 'card', text, entities, buttons, until } as const
  putOutbox(sqlite, { origin: `approval:${id}`, body, place }, at)
  return true
}

const CardSchema = z.object({
  n: z.number(),
  id: z.string(),
  origin: z.string(),
  state: z.enum(['waiting', 'sent']),
})
type Card = z.infer<typeof CardSchema>
/** From the few cards to their approvals, never through all approvals. */
export const CARDS = `
  SELECT o.n, a.id, o.origin, o.state FROM telegram_outbox o
    CROSS JOIN approvals a ON a.id = substr(o.origin, length('approval:') + 1)
  WHERE o.kind = 'card' AND o.state != 'dropped'`
export const DECIDED_CARDS = `${CARDS} AND a.phase != 'human_pending'
  AND NOT EXISTS (SELECT 1 FROM telegram_outbox e WHERE e.origin = 'decided:' || a.id)`
const cardsBy = (sqlite: DatabaseSync, sql: string) =>
  z.array(CardSchema).parse(sqlite.prepare(sql).all())
/** Those that can still be answered or still go out: a decided one may stand in the queue. */
export const openCards = (sqlite: DatabaseSync): Card[] =>
  cardsBy(sqlite, `${CARDS} AND (a.phase = 'human_pending' OR o.state = 'waiting')`)

/** Those that are decided by now, wherever that was. */
export function closeCards(
  sqlite: DatabaseSync,
  options: ApprovalReadOptions,
  at: string,
): boolean {
  const cards = cardsBy(sqlite, DECIDED_CARDS)
  for (const { n, id } of cards) {
    const row = readApprovalRow(sqlite, id)
    const approval = row && approvalView(sqlite, row, options)
    const said = (approval && decidedText(approval)) ?? 'This is no longer waiting.'
    const text = `${nameOf(sqlite, approval?.agentId ?? null)} asked for your approval. ${said}`
    // One that still waits goes there first: after a crash it may stand there already, and only an edit takes its buttons away.
    putOutbox(sqlite, { origin: `decided:${id}`, body: { kind: 'edit', n, text } }, at)
  }
  return cards.length > 0
}

/** `text` takes the place of the question and its buttons. */
export function takeCardBack(
  sqlite: DatabaseSync,
  { n, id, state }: Pick<Card, 'n' | 'id' | 'state'>,
  text: string,
  at: string,
): void {
  if (state === 'waiting') changeOut(sqlite, n, { kind: 'text', text })
  // Before all that waits: until then the question can be read there.
  else putOutbox(sqlite, { origin: `off:${id}`, body: { kind: 'edit', n, text }, urgent: true }, at)
}
