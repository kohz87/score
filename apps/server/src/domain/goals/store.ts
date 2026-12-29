import {
  GoalOrdersSchema,
  GoalOutcomeSchema,
  GoalPartStateSchema,
  GoalPauseReasonSchema,
  GoalStateSchema,
  type GoalOrders,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'

// The rows of goals (decision 240), read and written in one place.

const GoneSchema = z.object({
  agentId: z.string(),
  /** From the time it was there. */
  name: z.string(),
  from: z.enum(['room', 'team']),
  /** The round in which it left: that one stays as long as it was. */
  round: z.int().default(0),
})
export type Gone = z.infer<typeof GoneSchema>
const GoalRowSchema = z.object({
  id: z.string(),
  room_id: z.string(),
  job_id: z.string(),
  message_id: z.string(),
  state: GoalStateSchema,
  version: z.int(),
  round: z.int(),
  commit_id: z.string().nullable(),
  branch: z.string().nullable(),
  work_copy: z.string().nullable(),
  news: z.int(),
  started_at: z.string().nullable(),
  paused_at: z.string().nullable(),
  pause_reason: GoalPauseReasonSchema.nullable(),
  pause_note: z.string().nullable(),
  ended_at: z.string().nullable(),
  outcome: GoalOutcomeSchema.nullable(),
  end_note: z.string().nullable(),
  /** In a room: who was on the card and has left. */
  gone: z.string().transform((text) => z.array(GoneSchema).parse(JSON.parse(text))),
})
export type GoalRow = z.infer<typeof GoalRowSchema>

const PartRowSchema = z.object({
  id: z.string(),
  goal_id: z.string(),
  round: z.int(),
  parent_id: z.string().nullable(),
  depth: z.int(),
  agent_id: z.string(),
  own: z.int(),
  words: z.string(),
  state: GoalPartStateSchema,
  waits_for: z.string().nullable(),
  work_room_id: z.string().nullable(),
  work_job_id: z.string().nullable(),
  restarts: z.int(),
  changed: z.int(),
  commit_id: z.string().nullable(),
  result: z.string().nullable(),
})
export type PartRow = z.infer<typeof PartRowSchema>

export function findGoal(sqlite: DatabaseSync, id: string): GoalRow | null {
  const row = sqlite.prepare('SELECT * FROM goals WHERE id = ?').get(id)
  return row === undefined ? null : GoalRowSchema.parse(row)
}
export function goalRow(sqlite: DatabaseSync, id: string): GoalRow {
  const found = findGoal(sqlite, id)
  if (!found) throw new HttpError(404, 'not_found', 'Couldn’t find that goal.')
  return found
}

/** The open goal of a chat. One whose message was deleted before it was started shows nowhere, so it isn't open to anybody. */
/** The newest goal that was started in this chat, over or not. */
export function lastStarted(
  sqlite: DatabaseSync,
  { roomId, jobId }: { roomId: string; jobId: string },
): string | null {
  const row = sqlite
    .prepare(
      'SELECT id FROM goals WHERE job_id = ? AND room_id = ? AND started_at IS NOT NULL ORDER BY started_at DESC, rowid DESC LIMIT 1',
    ) // prettier-ignore
    .get(jobId, roomId)
  return row === undefined ? null : String(row['id'])
}
export function openGoal(sqlite: DatabaseSync, jobId: string): GoalRow | null {
  const row = sqlite
    .prepare(
      `SELECT g.* FROM goals g WHERE g.job_id = ? AND g.state != 'ended'
       AND (g.state != 'filling' OR EXISTS
         (SELECT 1 FROM messages m WHERE m.id = g.message_id AND m.deleted_at IS NULL))`,
    )
    .get(jobId)
  return row === undefined ? null : GoalRowSchema.parse(row)
}

/** Null: it stands in a one-to-one chat. Else its room. */
export function roomOfGoal(
  sqlite: DatabaseSync,
  goal: Pick<GoalRow, 'room_id'>,
): { id: string; name: string } | null {
  const row = sqlite
    .prepare("SELECT id, name FROM rooms WHERE id = ? AND kind != 'direct'")
    .get(goal.room_id)
  return row === undefined ? null : { id: String(row['id']), name: String(row['name']) }
}

/** Who speaks for the goal `g` of the room `r`: the agent of a one-to-one chat; in a room, who starts by the newest card. */
export const GOAL_AGENT = `CASE WHEN r.kind = 'direct' THEN r.lead_agent_id ELSE
  (SELECT json_extract(o.orders, '$.starts') FROM goal_orders o WHERE o.goal_id = g.id ORDER BY o.n DESC LIMIT 1) END`
export const chatAgent = (sqlite: DatabaseSync, goal: Pick<GoalRow, 'id'>): string | null =>
  (
    sqlite
      .prepare(
        `SELECT ${GOAL_AGENT} AS id FROM goals g JOIN rooms r ON r.id = g.room_id WHERE g.id = ?`,
      )
      .get(goal.id) as { id: string | null } | undefined
  )?.id ?? null

export interface Orders {
  n: number
  orders: GoalOrders
}
const OrdersRowSchema = z.object({ n: z.int(), orders: z.string() })
const asOrders = (row: unknown): Orders => {
  const { n, orders } = OrdersRowSchema.parse(row)
  return { n, orders: GoalOrdersSchema.parse(JSON.parse(orders)) }
}
/** What the card says now. */
export const newestOrders = (sqlite: DatabaseSync, goalId: string): Orders =>
  asOrders(
    sqlite
      .prepare('SELECT n, orders FROM goal_orders WHERE goal_id = ? ORDER BY n DESC LIMIT 1')
      .get(goalId),
  )
/** What the round that runs works by; before the first one, what the card says. */
export function ordersInForce(sqlite: DatabaseSync, goal: Pick<GoalRow, 'id' | 'round'>): Orders {
  const row = sqlite
    .prepare(
      `SELECT o.n, o.orders FROM goal_rounds r JOIN goal_orders o ON o.goal_id = r.goal_id AND o.n = r.orders_n
       WHERE r.goal_id = ? AND r.round = ?`,
    )
    .get(goal.id, goal.round)
  return row === undefined ? newestOrders(sqlite, goal.id) : asOrders(row)
}

/** Since the round began the person wrote other words, or another line under "Done when": nobody worked on that yet. */
export function changeWaits(
  sqlite: DatabaseSync,
  goal: Pick<GoalRow, 'id' | 'round'>,
  newest = newestOrders(sqlite, goal.id).orders,
): boolean {
  const asked = ({ text, doneWhen }: GoalOrders) => JSON.stringify([text, doneWhen])
  return asked(newest) !== asked(ordersInForce(sqlite, goal).orders)
}

/** The time that the person chose is over. */
export function timeIsOver(sqlite: DatabaseSync, goalId: string, now: string): boolean {
  const { end } = newestOrders(sqlite, goalId).orders
  return end.kind === 'time' && now >= end.at
}
/** A change that was saved in time still gets one round, although the time has passed since. A later one needs another time. */
export const changeIsOwed = (sqlite: DatabaseSync, goal: GoalRow, now: string): boolean =>
  goal.round > 0 && timeIsOver(sqlite, goal.id, now) && changeWaits(sqlite, goal)

/** A version that a round has worked by stays as it is; the change is the next one. */
export function writeOrders(
  sqlite: DatabaseSync,
  goalId: string,
  orders: GoalOrders,
  now: string,
): void {
  const text = JSON.stringify(GoalOrdersSchema.parse(orders))
  const { n, used } = z.object({ n: z.int(), used: z.int() }).parse(
    sqlite
      .prepare(
        `SELECT COALESCE(MAX(o.n), 0) AS n, EXISTS (SELECT 1 FROM goal_rounds r
           WHERE r.goal_id = ?1 AND r.orders_n = (SELECT MAX(n) FROM goal_orders WHERE goal_id = ?1)) AS used
         FROM goal_orders o WHERE o.goal_id = ?1`,
      )
      .get(goalId),
  )
  if (n === 0 || used === 1)
    sqlite
      .prepare('INSERT INTO goal_orders (goal_id, n, orders, written_at) VALUES (?, ?, ?, ?)')
      .run(goalId, n + 1, text, now)
  else
    sqlite
      .prepare('UPDATE goal_orders SET orders = ?, written_at = ? WHERE goal_id = ? AND n = ?')
      .run(text, now, goalId, n)
}

type Change = Partial<Omit<GoalRow, 'id' | 'room_id' | 'job_id' | 'message_id' | 'gone'>>
export function noteGone(sqlite: DatabaseSync, goalId: string, gone: readonly Gone[]): void {
  sqlite.prepare('UPDATE goals SET gone = ? WHERE id = ?').run(JSON.stringify(gone), goalId)
}
/** The goals of chats that are deleted for good, with everything that hangs on them. */
export function forgetGoals(sqlite: DatabaseSync, roomId: string): void {
  sqlite.prepare('DELETE FROM goals WHERE room_id = ?').run(roomId)
}
/** The columns come from the type, never from a request. */
export function updateGoal(sqlite: DatabaseSync, goalId: string, change: Change, now: string) {
  const names = Object.keys(change) as (keyof Change)[]
  sqlite
    .prepare(
      `UPDATE goals SET ${[...names, 'updated_at'].map((name) => `${name} = ?`).join(', ')} WHERE id = ?`,
    ) // prettier-ignore
    .run(...names.map((name) => change[name] ?? null), now, goalId)
}

export const partsOfRound = (sqlite: DatabaseSync, goalId: string, round: number): PartRow[] =>
  z
    .array(PartRowSchema)
    .parse(
      sqlite
        .prepare('SELECT * FROM goal_parts WHERE goal_id = ? AND round = ? ORDER BY n')
        .all(goalId, round),
    )
export const isOpenPart = ({ state }: Pick<PartRow, 'state'>) =>
  state === 'waits' || state === 'working'

/** The goal is over: nothing of it works or waits any more. */
export function closeWork(sqlite: DatabaseSync, goalId: string, now: string): void {
  sqlite
    .prepare(
      "UPDATE goal_parts SET state = 'stopped', waits_for = NULL, ended_at = ? WHERE goal_id = ? AND ended_at IS NULL",
    )
    .run(now, goalId)
  sqlite
    .prepare('UPDATE goal_rounds SET ended_at = ? WHERE goal_id = ? AND ended_at IS NULL')
    .run(now, goalId)
}

export const goalEvent = (goal: Pick<GoalRow, 'id' | 'room_id' | 'job_id'>): DomainEventDraft => ({
  type: 'goal.changed',
  data: { id: goal.id, roomId: goal.room_id, jobId: goal.job_id },
})
