import type { GoalOrders } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { assertJobOpen } from '../exchanges/job-life.ts'
import { closeChatAfter } from './chat-after.ts'
import { assertChatIsFree, assertNotLeft, backAgain, leftStarter } from './in-room.ts'
import { agentsOf, onTheList, problemOf, tidied } from './orders.ts'
import { NO_RUNNER, type GoalServices } from './seam.ts'
import { changeWaits, closeWork, goalEvent, goalRow, newestOrders, noteGone, openGoal, updateGoal, writeOrders, type GoalRow } from './store.ts' // prettier-ignore
import { countAnew } from './work/brake.ts'
import { noteLimit } from './work/store.ts'

// What a person does with a goal (decision 240). Only routes for a paired browser and the person's own message lead here:
// no agent, trigger or text from outside does. What the runner does is in `door.ts`.

const refuse = (message: string) => new HttpError(409, 'conflict', message)
const OVER = 'This goal has ended.'
const LAST_ROUND = 'This is the last round. Give the goal one more round for this change.'
interface With {
  services: GoalServices
  now: string
}

/** The card as it is before anybody filled it in. */
export const emptyOrders = (text: string, agentId: string, added: string[] = []): GoalOrders => ({
  ...{ text, starts: agentId, added, screens: {}, end: { kind: 'rounds', rounds: 10 } },
  ...{ stopEarly: true, goOnAfterReset: false, doneWhen: [] },
  askFirst: { look: true, packages: true },
})

/** In the write that stores the person's message. */
export function makeGoal(
  sqlite: DatabaseSync,
  goal: { id: string; roomId: string; jobId: string; messageId: string; agentId: string; text: string; added?: string[] }, // prettier-ignore
  now: string,
): DomainEventDraft[] {
  if (openGoal(sqlite, goal.jobId))
    throw refuse('This chat has a goal already. End it first, or use its card.')
  // A card that was deleted with its message before it was started.
  sqlite
    .prepare(
      "UPDATE goals SET state = 'ended', outcome = 'discarded', ended_at = ?1, updated_at = ?1 WHERE job_id = ?2 AND state = 'filling'",
    ) // prettier-ignore
    .run(now, goal.jobId)
  sqlite
    .prepare(
      `INSERT INTO goals (id, room_id, job_id, message_id, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'filling', ?, ?)`,
    )
    .run(goal.id, goal.roomId, goal.jobId, goal.messageId, now, now)
  writeOrders(sqlite, goal.id, emptyOrders(goal.text, goal.agentId, goal.added), now)
  return [goalEvent(goalRow(sqlite, goal.id))]
}

function asRead(sqlite: DatabaseSync, id: string, version: number): GoalRow {
  const goal = goalRow(sqlite, id)
  if (goal.state === 'ended') throw refuse(OVER)
  if (goal.version !== version)
    throw refuse('The goal was changed somewhere else. Read it again before you go on.')
  return goal
}

/** A card that is being filled in is kept as it is; a change of a goal that was started has to be whole. */
export function saveOrders(
  sqlite: DatabaseSync,
  id: string,
  { version, orders }: { version: number; orders: GoalOrders },
  { services, now }: With,
): DomainEventDraft[] {
  const goal = asRead(sqlite, id, version)
  const filling = goal.state === 'filling'
  const gone = backAgain(goal.gone, orders.added)
  const next = filling ? orders : tidied(orders, agentsOf(sqlite, id, gone))
  const problem = filling
    ? null
    : problemOf(sqlite, next, { services, goalId: id, gone, jobId: goal.job_id, round: goal.round, now }) // prettier-ignore
  if (problem) throw new HttpError(422, 'not_ready', problem)
  // Nobody would work on it any more, and the goal could only end as not met. An end by a time has to be still to come anyway.
  const last = goal.round > 0 && next.end.kind === 'rounds' && next.end.rounds <= goal.round
  if (!filling && last && changeWaits(sqlite, goal, next))
    throw new HttpError(422, 'not_ready', LAST_ROUND)
  writeOrders(sqlite, id, next, now)
  if (gone.length < goal.gone.length) noteGone(sqlite, id, gone)
  updateGoal(sqlite, id, { version: goal.version + 1 }, now)
  return [goalEvent(goal)]
}

export function startGoal(
  sqlite: DatabaseSync,
  id: string,
  version: number,
  { services, now }: With,
): DomainEventDraft[] {
  const goal = asRead(sqlite, id, version)
  if (goal.state !== 'filling') throw refuse('This goal was started already.')
  if (!services.runner) throw new HttpError(409, 'no_runner', NO_RUNNER)
  assertJobOpen(sqlite, goal.job_id)
  assertChatIsFree(sqlite, goal)
  const orders = tidied(newestOrders(sqlite, id).orders, agentsOf(sqlite, id))
  const problem = problemOf(sqlite, orders, {
    services,
    goalId: id,
    jobId: goal.job_id,
    round: 0,
    now,
  })
  if (problem) throw new HttpError(422, 'not_ready', problem)
  writeOrders(sqlite, id, orders, now)
  updateGoal(sqlite, id, { state: 'waiting', started_at: now, version: goal.version + 1 }, now)
  return [goalEvent(goal)]
}

/** Stop: nothing is lost, it can go on. */
export function stopGoal(sqlite: DatabaseSync, id: string, now: string): DomainEventDraft[] {
  const goal = goalRow(sqlite, id)
  if (goal.state === 'paused') return []
  if (goal.state !== 'waiting' && goal.state !== 'running')
    throw refuse(goal.state === 'ended' ? OVER : 'This goal was not started yet.')
  updateGoal(sqlite, id, { state: 'paused', paused_at: now, pause_reason: 'you' }, now)
  return [goalEvent(goal)]
}

const NOT_PAUSED = { paused_at: null, pause_reason: null, pause_note: null }

export function goOn(sqlite: DatabaseSync, id: string, { services, now }: With) {
  const goal = goalRow(sqlite, id)
  if (goal.state !== 'paused')
    throw refuse(goal.state === 'ended' ? OVER : 'This goal isn’t paused.')
  if (!services.runner) throw new HttpError(409, 'no_runner', NO_RUNNER)
  assertNotLeft(sqlite, goal)
  // It tries at once, whatever a plan's limit was thought to do.
  noteLimit(sqlite, id, null)
  countAnew(sqlite, id)
  // The person says that it is worth going on, so the brake begins to count anew.
  updateGoal(sqlite, id, { state: 'waiting', ...NOT_PAUSED, news: goal.news + 1 }, now)
  return [goalEvent(goal)]
}

/** The one who started has left the room or the team: the person lets another agent of the card go on (decision 257). */
export function takeOver(
  sqlite: DatabaseSync,
  id: string,
  agentId: string,
  { services, now }: With,
): DomainEventDraft[] {
  const goal = goalRow(sqlite, id)
  if (goal.state === 'ended') throw refuse(OVER)
  if (goal.state !== 'paused' || !leftStarter(sqlite, goal))
    throw refuse('Nobody has to take over this goal.')
  const { orders } = newestOrders(sqlite, id)
  const known = agentsOf(sqlite, id)
  if (!onTheList(orders, known, goal.gone).agents.some((one) => one.agentId === agentId))
    throw refuse('Only an agent that is on the goal’s card can take over.')
  const added = orders.added.filter((one) => one !== agentId)
  const next = tidied({ ...orders, starts: agentId, added }, known)
  writeOrders(sqlite, id, next, now)
  updateGoal(sqlite, id, { version: goal.version + 1 }, now)
  return goOn(sqlite, id, { services, now })
}

/** "Discard" of a card that was never started, "End the goal" of any other. */
export function endGoal(sqlite: DatabaseSync, id: string, now: string): DomainEventDraft[] {
  const goal = goalRow(sqlite, id)
  if (goal.state === 'ended') return []
  closeWork(sqlite, id, now)
  const how =
    goal.state === 'filling'
      ? { outcome: 'discarded' as const }
      : { outcome: 'not_met' as const, end_note: 'You ended it.' }
  updateGoal(sqlite, id, { state: 'ended', ended_at: now, ...how, ...NOT_PAUSED }, now)
  // A card that is only being filled in keeps no chat open.
  if (goal.state === 'filling') return [goalEvent(goal)]
  return [goalEvent(goal), ...closeChatAfter(sqlite, goal.job_id, now)]
}
