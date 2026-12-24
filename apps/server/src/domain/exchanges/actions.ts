import type { DatabaseSync } from 'node:sqlite'
import {
  EXCHANGE_LIMITS,
  ExchangeReceiptSchema,
  ROUTING_ACTIONS,
  type ExchangeAction,
  type ExchangeReceipt,
} from '@score/contract'
import { z } from 'zod'
import { redactValue } from '../../redact.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { joinsRooms, NO_HANDOFFS } from '../room-agents.ts'
import { exchangeRow, jobRow, type ExchangeRow } from './store.ts'
import { leadExtensionMax } from './turn-limits.ts'
import { hasCapabilityText, hashXtc } from './capability.ts'

// Staging an agent's action (docs/briefs/11.0-bold.md §4.2–§4.4). A call is checked at once and answered with a
// receipt; nothing happens until the turn completes (apply.ts). One routing action per turn, but questions to several
// agents go together; any other second one must name the first in `replaces`.

export const TurnSchema = z.object({
  turn_id: z.string(),
  room_id: z.string(),
  job_id: z.string().nullable(),
  agent_id: z.string(),
  exchange_id: z.string().nullable(),
  state: z.enum(['pending', 'active', 'completed', 'failed']),
})
export type Turn = z.infer<typeof TurnSchema>

const TURN_SELECT =
  'SELECT turn_id, room_id, job_id, agent_id, exchange_id, state FROM message_runs'

/** The live turn a capability belongs to, for the agent presenting it; null for anything else. */
export function turnForCapability(
  sqlite: DatabaseSync,
  capability: string,
  agentId: string,
): Turn | null {
  const row = sqlite
    .prepare(`${TURN_SELECT} WHERE xtc_hash = ? AND state IN ('pending', 'active')`)
    .get(hashXtc(capability))
  const turn = row === undefined ? null : TurnSchema.parse(row)
  return turn && turn.agent_id === agentId ? turn : null
}

export function turnById(sqlite: DatabaseSync, turnId: string): Turn | null {
  const row = sqlite.prepare(`${TURN_SELECT} WHERE turn_id = ?`).get(turnId)
  return row === undefined ? null : TurnSchema.parse(row)
}

/** Members of a room, its lead included. */
export function roomMembers(sqlite: DatabaseSync, roomId: string): string[] {
  const row = z
    .object({ members: z.string(), lead_agent_id: z.string().nullable() })
    .parse(sqlite.prepare('SELECT members, lead_agent_id FROM rooms WHERE id = ?').get(roomId))
  const members = z.array(z.string()).parse(JSON.parse(row.members))
  return row.lead_agent_id && !members.includes(row.lead_agent_id)
    ? [...members, row.lead_agent_id]
    : members
}

export const isRouting = (action: ExchangeAction['action']): boolean =>
  ROUTING_ACTIONS.includes(action)

/** One action per group and turn: routing, the answer mark, or the lead's decision on a budget pause. */
export function actionGroup(action: ExchangeAction['action']): 'routing' | 'reply' | 'decision' {
  if (isRouting(action)) return 'routing'
  return action === 'reply' ? 'reply' : 'decision'
}

const StoredSchema = z.object({
  command_id: z.string(),
  action: z.string(),
  args: z.string(),
  state: z.string(),
  receipt: z.string(),
})

/** Asks above this one, counting the exchange itself when it is an ask. */
function askDepth(sqlite: DatabaseSync, exchange: ExchangeRow | null): number {
  let depth = 0
  for (let at = exchange; at; at = at.parent_id ? exchangeRow(sqlite, at.parent_id) : null)
    if (at.kind === 'ask') depth++
  return depth
}

function refusal(action: ExchangeAction, commandId: string, code: string, message: string) {
  return ExchangeReceiptSchema.parse({
    status: 'refused',
    commandId,
    action: action.action,
    code,
    message,
  })
}

/** The paused exchange this turn is there to decide on, if any. */
const decidesOn = (sqlite: DatabaseSync, turnId: string) =>
  sqlite
    .prepare("SELECT id FROM exchanges WHERE decider_turn_id = ? AND state = 'paused_budget'")
    .get(turnId) as { id: string } | undefined

/** Whether the turn is there to answer another agent's question: only then is there something to mark as the answer. */
export function answersQuestion(
  sqlite: DatabaseSync,
  turn: Pick<Turn, 'turn_id' | 'agent_id'> & { exchange_id?: string | null | undefined },
): boolean {
  const exchange = turn.exchange_id ? exchangeRow(sqlite, turn.exchange_id) : null
  return (
    exchange?.kind === 'ask' &&
    exchange.to_agent_id === turn.agent_id &&
    !decidesOn(sqlite, turn.turn_id)
  )
}

/** Why this agent of the room can't be handed work, or null. */
function cannotTake(sqlite: DatabaseSync, agentId: string): [string, string] | null {
  // It is a member of its own Direct chat, where others may work too.
  if (!joinsRooms(sqlite, agentId)) return ['not_allowed', NO_HANDOFFS(agentId)]
  return agentAdmits(sqlite, agentId)
    ? null
    : ['not_member', `${agentId} can’t take work right now (retired or being removed).`]
}

/**
 * Whether the turn has any use for the words and tools that route work: somebody else in the room can be handed it, or the
 * turn belongs to an exchange or decides on one. Told of them with nobody there, an agent ends its answer by explaining that
 * it routed nothing (RT.U3-16). A one-to-one chat is always such a place.
 */
export function routesWork(
  sqlite: DatabaseSync,
  turn: Pick<Turn, 'turn_id' | 'room_id' | 'agent_id'> & {
    exchange_id?: string | null | undefined
  },
): boolean {
  const { room_id: roomId, agent_id: me } = turn
  if (sqlite.prepare("SELECT 1 FROM rooms WHERE id = ? AND kind = 'direct'").get(roomId))
    return false
  if (turn.exchange_id || decidesOn(sqlite, turn.turn_id)) return true
  return roomMembers(sqlite, roomId).some((id) => id !== me && cannotTake(sqlite, id) === null)
}

/** Why this agent may not take this action in this turn, or null. */
function whyNot(sqlite: DatabaseSync, turn: Turn, action: ExchangeAction): [string, string] | null {
  const routing = z
    .object({ routing: z.string() })
    .parse(sqlite.prepare('SELECT routing FROM rooms WHERE id = ?').get(turn.room_id)).routing
  if (routing !== 'exchanges' || !turn.job_id)
    return ['not_allowed', 'This room hands work on with @mentions, not with actions.']
  const exchange = turn.exchange_id ? exchangeRow(sqlite, turn.exchange_id) : null
  // The lead's turn deciding a budget pause may only extend or stop that exchange, and nothing else may.
  const deciding = decidesOn(sqlite, turn.turn_id)
  if (actionGroup(action.action) === 'decision') {
    if (!deciding)
      return [
        'not_allowed',
        'Only the lead, when asked to decide on a paused exchange, can do that.',
      ]
    const budget = leadExtensionMax(jobRow(sqlite, turn.job_id))
    if (action.action === 'extend' && action.turns > budget)
      return ['not_allowed', `You can give at most ${budget} more turns.`]
    return null
  }
  if (deciding)
    return ['not_allowed', 'This turn only decides the paused exchange: extend it or stop it.']
  if ('to' in action) {
    if (action.to === turn.agent_id) return ['self', 'You can’t send this to yourself.']
    if (!roomMembers(sqlite, turn.room_id).includes(action.to))
      return ['not_member', `${action.to} isn’t in this room.`]
    const cannot = cannotTake(sqlite, action.to)
    if (cannot) return cannot
  }
  const reviewing =
    exchange?.kind === 'review' &&
    exchange.to_agent_id === turn.agent_id &&
    exchange.state === 'live'
  switch (action.action) {
    case 'approve':
    case 'send_back':
      return reviewing ? null : ['not_allowed', 'Only the reviewer of an open review can do that.']
    case 'reply':
      return answersQuestion(sqlite, turn)
        ? null
        : ['not_allowed', 'There is no question to you to reply to in this turn.']
    case 'review': {
      const holder = jobRow(sqlite, turn.job_id)?.holder_agent_id
      return holder === turn.agent_id
        ? null
        : [
            'not_allowed',
            `Only the one who has the work (${holder ?? 'nobody yet'}) can ask for a review.`,
          ]
    }
    case 'ask':
      return askDepth(sqlite, exchange) >= EXCHANGE_LIMITS.askDepth
        ? ['not_allowed', 'Questions can’t be nested deeper; answer with what you have.']
        : null
    case 'handoff':
    case 'extend':
    case 'stop_exchange':
      return null
  }
}

function plainReceipt(sqlite: DatabaseSync, turn: Turn, action: ExchangeAction): string {
  const exchange = turn.exchange_id ? exchangeRow(sqlite, turn.exchange_id) : null
  const author = exchange?.from_agent_id ?? 'the author'
  switch (action.action) {
    case 'handoff':
      return `Will go to ${action.to} when your turn ends.`
    case 'ask':
      return `${action.to} will be asked when your turn ends; the answer comes back to you.`
    case 'review':
      return `Will go to ${action.to} for review when your turn ends.`
    case 'approve':
      return `The review will be approved when your turn ends; ${author} hears it.`
    case 'send_back':
      return `Goes back to ${author} with your notes when your turn ends.`
    case 'reply':
      return `This will be your answer to ${author}.`
    case 'extend':
      return `The exchange gets ${action.turns} more turns when your turn ends.`
    case 'stop_exchange':
      return 'The exchange stops when your turn ends.'
  }
}

/**
 * Stages one action of a turn and returns its receipt. Idempotent on (turn, commandId); refusals are stored too (so a
 * repeat answers the same), except a capability in the arguments, which is stored nowhere.
 */
export function stageAction(
  sqlite: DatabaseSync,
  req: { turn: Turn; commandId: string; action: ExchangeAction; channel: 'bridge' | 'block' },
  now: string,
): ExchangeReceipt {
  const { turn, commandId, action } = req
  if (hasCapabilityText(action))
    return refusal(
      action,
      commandId,
      'capability_in_text',
      'A field contains something shaped like a capability; remove it.',
    )
  const stored = sqlite
    .prepare('SELECT * FROM exchange_actions WHERE turn_id = ? AND command_id = ?')
    .get(turn.turn_id, commandId)
  if (stored !== undefined)
    return ExchangeReceiptSchema.parse(JSON.parse(StoredSchema.parse(stored).receipt))
  const record = (state: 'staged' | 'refused', receipt: ExchangeReceipt) => {
    sqlite
      .prepare(
        `INSERT INTO exchange_actions (turn_id, command_id, action, args, channel, state, receipt, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        turn.turn_id,
        commandId,
        action.action,
        // Kept as sent while the turn runs: the staged action is applied from here when the turn settles, and redaction
        // would rewrite prose the next agent and the person read. `redactSettledActions` redacts it then (D6).
        JSON.stringify(action),
        req.channel,
        state,
        JSON.stringify(receipt),
        now,
      )
    return receipt
  }
  const why = whyNot(sqlite, turn, action)
  if (why) return record('refused', refusal(action, commandId, why[0], why[1]))
  // One routing action per turn, and one reply: a later one must say which earlier one it replaces. Questions to different
  // agents stand beside each other.
  const same = z
    .array(StoredSchema)
    .parse(
      sqlite
        .prepare("SELECT * FROM exchange_actions WHERE turn_id = ? AND state = 'staged'")
        .all(turn.turn_id),
    )
    .filter(
      (row) => actionGroup(row.action as ExchangeAction['action']) === actionGroup(action.action),
    )
  const replaces = 'replaces' in action ? action.replaces : undefined
  const replaced = (row: (typeof same)[number]) =>
    action.action === 'reply' || row.command_id === replaces
  const beside = same.filter((row) => !replaced(row))
  const clash = beside.find(
    (row) =>
      row.action !== 'ask' ||
      action.action !== 'ask' ||
      (JSON.parse(row.args) as { to: string }).to === action.to,
  )
  if (clash) {
    const what =
      clash.action === 'ask' && action.action === 'ask'
        ? `You already ask ${action.to} something this turn`
        : 'You already chose an action this turn'
    const how =
      beside.length === 1
        ? `To change it, pass replaces: ${clash.command_id}.`
        : 'Several questions can go together, but nothing else beside them.'
    return record(
      'refused',
      refusal(action, commandId, 'action_limit', `${what} (${clash.command_id}). ${how}`),
    )
  }
  for (const row of same.filter(replaced))
    sqlite
      .prepare(
        "UPDATE exchange_actions SET state = 'replaced' WHERE turn_id = ? AND command_id = ?",
      )
      .run(turn.turn_id, row.command_id)
  return record(
    'staged',
    ExchangeReceiptSchema.parse({
      status: 'staged',
      commandId,
      action: action.action,
      message:
        plainReceipt(sqlite, turn, action) +
        (beside.length > 0 ? ' All answers come to you together.' : ''),
    }),
  )
}

/** Once a turn's actions are applied or dropped, their stored text is redacted (D6): only the receipt needs it after. */
export function redactSettledActions(sqlite: DatabaseSync, turnId: string): void {
  const rows = z
    .array(z.object({ rowid: z.int(), args: z.string() }))
    .parse(
      sqlite
        .prepare("SELECT rowid, args FROM exchange_actions WHERE turn_id = ? AND state != 'staged'")
        .all(turnId),
    )
  const update = sqlite.prepare('UPDATE exchange_actions SET args = ? WHERE rowid = ?')
  for (const row of rows) update.run(JSON.stringify(redactValue(JSON.parse(row.args))), row.rowid)
}
