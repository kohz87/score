import type { DatabaseSync } from 'node:sqlite'
import type { Approval } from '@score/contract'
import { z } from 'zod'
import { readAgent } from '../domain/agents.ts'
import {
  approvalView,
  readApprovalRow,
  type ApprovalReadOptions,
} from '../domain/approval-store.ts'
import { redact } from '../redact.ts'
import { approvalMessage, decidedText } from './approval-text.ts'
import { FROM_TELEGRAM } from './chains.ts'
import { makeButton, putOutbox, type Place } from './outbox.ts'
import type { Bot } from './store.ts'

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
const WAITS = `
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
  SELECT id, status || ':' || id || ':' || coalesce(completed_at, revision), assignee, status, title, room_id, NULL, 0
  FROM score_tasks WHERE status IN ('blocked', 'done') AND updated_at >= ?1`

const SAID: Record<Row['what'], (who: string) => string> = {
  approval: (who) => `${who} waits for your approval`,
  question: (who) => `${who} asks you something`,
  pause: (who) => `${who} is paused and waits for you`,
  code: () => 'Code waits for your approval',
  blocked: (who) => `A task of ${who} waits for you`,
  done: (who) => `${who} is done with a task`,
}

const nameOf = (sqlite: DatabaseSync, agentId: string | null) =>
  (agentId && (readAgent(sqlite, agentId)?.name ?? agentId)) || 'An agent'
export function chatName(sqlite: DatabaseSync, roomId: string): string {
  const row = z
    .object({ name: z.string(), kind: z.string(), lead: z.string().nullable() })
    .optional()
    .parse(
      sqlite
        .prepare('SELECT name, kind, lead_agent_id AS lead FROM rooms WHERE id = ?')
        .get(roomId),
    )
  if (!row) return 'a chat that is gone'
  return row.kind === 'direct' && row.lead ? nameOf(sqlite, row.lead) : row.name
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
  // The title of a task is no content of a call; the person or an agent gave it to be read in lists.
  const title = row.title === null ? '' : `: ${row.title}`
  return redact(`${SAID[row.what](nameOf(sqlite, row.agent_id))}${chat}${title}.`).slice(0, 1000)
}

export const waitingRows = (sqlite: DatabaseSync, since: string): Row[] =>
  z.array(RowSchema).parse(sqlite.prepare(WAITS).all(since))

/** An approval as it stands now. */
export function readApproval(
  sqlite: DatabaseSync,
  id: string,
  options: ApprovalReadOptions,
): Approval | null {
  const row = readApprovalRow(sqlite, id)
  return row?.visible ? approvalView(sqlite, row, options) : null
}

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
    const approval = row.what === 'approval' ? readApproval(sqlite, row.id, options) : null
    if (
      approval &&
      bot.approvals &&
      approval.actionable &&
      putCard(sqlite, bot, approval, place, at)
    )
      continue
    // Doing it is a thing of Score's pages.
    const more = row.what === 'done' ? '' : ' Open Score to answer.'
    const body = { kind: 'text', text: lineOf(sqlite, row) + more } as const
    putOutbox(sqlite, { origin: row.origin, body, place }, at)
  }
  return closeCards(sqlite, options, at) || told
}

function putCard(
  sqlite: DatabaseSync,
  bot: Bot,
  approval: Approval,
  place: Place | null,
  at: string,
): boolean {
  const asked = approvalMessage(approval, nameOf(sqlite, approval.agentId))
  if (!asked || !bot.person || approval.expiresAt === null) return false
  const button = (choice: 'once' | 'deny') =>
    makeButton(
      sqlite,
      {
        ...{ userId: bot.person!.id, kind: 'approval', about: approval.id, choice },
        ...{ digest: asked.digest, endsAt: approval.expiresAt! },
      },
      at,
    )
  const buttons = [
    [{ text: 'Approve', data: button('once') }],
    [{ text: 'Don’t', data: button('deny') }],
  ]
  const { text, entities } = asked
  const body = { kind: 'card', approvalId: approval.id, text, entities, buttons } as const
  putOutbox(sqlite, { origin: `approval:${approval.id}`, body, place }, at)
  return true
}

/** Questions that stand in Telegram with buttons, and are decided by now, wherever that was. */
function closeCards(sqlite: DatabaseSync, options: ApprovalReadOptions, at: string): boolean {
  const cards = z.array(z.object({ n: z.number(), id: z.string() })).parse(
    sqlite
      .prepare(
        `SELECT o.n, a.id FROM telegram_outbox o JOIN approvals a ON o.origin = 'approval:' || a.id
         WHERE o.kind = 'card' AND o.state != 'dropped' AND a.phase != 'human_pending'
           AND NOT EXISTS (SELECT 1 FROM telegram_outbox e WHERE e.origin = 'decided:' || a.id)`,
      )
      .all(),
  )
  for (const { n, id } of cards) {
    const row = readApprovalRow(sqlite, id)
    const approval = row && approvalView(sqlite, row, options)
    const said = (approval && decidedText(approval)) ?? 'This is no longer waiting.'
    const text = `${nameOf(sqlite, approval?.agentId ?? null)} asked for your approval. ${said}`
    putOutbox(sqlite, { origin: `decided:${id}`, body: { kind: 'edit', n, text } }, at)
  }
  return cards.length > 0
}
