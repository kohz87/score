import type { GoalPauseReason } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { lineViews, newestTick } from './lines.ts'
import { agentsOf, onTheList, problemOf } from './orders.ts'
import type { GoalServices } from './seam.ts'
import { closeChatAfter } from './chat-after.ts'
import { changeIsOwed, changeWaits, closeWork, goalEvent, goalRow, isOpenPart, newestOrders, ordersInForce, partsOfRound, updateGoal, type GoalRow, type PartRow, timeIsOver } from './store.ts' // prettier-ignore

// The door of the runner (decision 240): the only place that begins rounds, gives parts and ticks lines. No route, tool or
// message leads here (scripts/goal-door-static.test.mjs). Each function works inside the caller's write. What an agent asked
// for and may not have is answered with `refused`; a mistake of the runner itself throws.

export const MAX_OPEN_PARTS = 20
export const MAX_DEPTH = 4
/** The same agents so often with nothing new, and it pauses. */
export const CIRCLE = 3

type Refusal = 'over' | 'brake' | 'not_ready' | 'not_listed' | 'too_deep' | 'too_many' | 'own_work'
interface Said {
  events: DomainEventDraft[]
  refused: Refusal | null
}
type Given = Said & { partId: string | null }
const no = (refused: Refusal, events: DomainEventDraft[] = []): Given => ({ events, refused, partId: null }) // prettier-ignore
const mistake = (what: string) => new Error(`goal runner: ${what}`)

function running(sqlite: DatabaseSync, goalId: string): GoalRow {
  const goal = goalRow(sqlite, goalId)
  if (goal.state !== 'running') throw mistake(`the goal is ${goal.state}`)
  return goal
}
function openPart(sqlite: DatabaseSync, goal: GoalRow, partId: string): PartRow {
  const part = partsOfRound(sqlite, goal.id, goal.round).find(({ id }) => id === partId)
  if (!part || !isOpenPart(part)) throw mistake('no such part is open in this round')
  return part
}
const roundOpen = (sqlite: DatabaseSync, { id, round }: GoalRow): boolean =>
  sqlite
    .prepare('SELECT 1 FROM goal_rounds WHERE goal_id = ? AND round = ? AND ended_at IS NULL')
    .get(id, round) !== undefined

/**
 * How often this agent gave to that one and it came back with nothing, since something new came. What is still open says
 * nothing yet, and what was stopped was not allowed to finish.
 */
const inVain = (sqlite: DatabaseSync, goal: GoalRow, from: string | null, to: string): number =>
  (
    sqlite
      .prepare(
        `SELECT count(*) AS n FROM goal_parts
         WHERE goal_id = ? AND from_agent IS ? AND agent_id = ? AND own = 0 AND news = ?
           AND state IN ('done', 'failed') AND changed = 0`,
      )
      .get(goal.id, from, to, goal.news) as { n: number }
  ).n

function addPart(
  sqlite: DatabaseSync,
  goal: GoalRow,
  part: { parent: PartRow | null; to: string; words: string; state: string; own?: boolean; id?: string }, // prettier-ignore
  now: string,
): string {
  const id = part.id ?? randomUUID()
  const { parent } = part
  sqlite
    .prepare(
      `INSERT INTO goal_parts (id, goal_id, round, parent_id, depth, from_agent, agent_id, own, words, state, news, given_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, goal.id, goal.round, parent?.id ?? null, parent ? parent.depth + 1 : 0],
      ...[parent?.agent_id ?? null, part.to, part.own ? 1 : 0, part.words, part.state],
      ...[goal.news, now],
    )
  return id
}

export function pauseGoal(
  sqlite: DatabaseSync,
  goalId: string,
  // "you" is the person's own press.
  { reason, note }: { reason: Exclude<GoalPauseReason, 'you'>; note: string | null },
  now: string,
): DomainEventDraft[] {
  const goal = goalRow(sqlite, goalId)
  if (goal.state !== 'waiting' && goal.state !== 'running') return []
  const paused = { state: 'paused' as const, paused_at: now, pause_reason: reason }
  updateGoal(sqlite, goalId, { ...paused, pause_note: note }, now)
  return [goalEvent(goal)]
}

/**
 * The next round, by the newest card. Refused: the end that the person chose is reached (`over`), the card can't be worked by
 * any more, or it goes in a circle; the last two pause.
 */
export function beginRound(
  sqlite: DatabaseSync,
  goalId: string,
  { commit, services, now }: { commit: string; services: GoalServices; now: string },
): Given {
  const goal = goalRow(sqlite, goalId)
  if (goal.state !== 'waiting' && goal.state !== 'running')
    throw mistake(`the goal is ${goal.state}`)
  if (roundOpen(sqlite, goal)) throw mistake('a round is still open')
  const { n, orders } = newestOrders(sqlite, goalId)
  const { end } = orders
  const owed = changeIsOwed(sqlite, goal, now)
  if (end.kind === 'rounds' ? goal.round >= end.rounds : timeIsOver(sqlite, goalId, now) && !owed)
    return no('over')
  const pause = (reason: 'problem' | 'brake', note: string) =>
    pauseGoal(sqlite, goalId, { reason, note }, now)
  const still = owed ? { ...orders, end: { kind: 'me' as const } } : orders
  const problem = problemOf(sqlite, still, {
    services,
    goalId,
    jobId: goal.job_id,
    round: goal.round,
    now,
  })
  if (problem) return no('not_ready', pause('problem', problem))
  if (inVain(sqlite, goal, null, orders.starts) >= CIRCLE)
    return no('brake', pause('brake', `${CIRCLE} rounds with nothing new.`))
  const round = goal.round + 1
  sqlite
    .prepare('INSERT INTO goal_rounds (goal_id, round, orders_n, started_at) VALUES (?, ?, ?, ?)')
    .run(goalId, round, n, now)
  updateGoal(sqlite, goalId, { state: 'running', round, commit_id: commit }, now)
  const part = { parent: null, to: orders.starts, words: 'The goal', state: 'working' }
  const partId = addPart(sqlite, goalRow(sqlite, goalId), part, now)
  return { events: [goalEvent(goal)], refused: null, partId }
}

/**
 * The agent who has the first part of the round has left (decision 257). The part goes to the one who takes over, by the newest card,
 * and stays the first: no round is counted for it. What was changed until then stays that of whoever changed it.
 */
export function replaceFirst(
  sqlite: DatabaseSync,
  goalId: string,
  now: string,
): { events: DomainEventDraft[]; partId: string } {
  const goal = running(sqlite, goalId)
  const parts = partsOfRound(sqlite, goalId, goal.round)
  const first = parts.find(({ parent_id }) => parent_id === null)
  if (!first || !isOpenPart(first)) throw mistake('the first part isn’t open')
  const { n, orders } = newestOrders(sqlite, goalId)
  if (orders.starts === first.agent_id) throw mistake('nobody else starts')
  for (const { id } of parts.filter((part) => part.id !== first.id && isOpenPart(part)))
    endPart(sqlite, goalId, id, { state: 'stopped', result: null, commit: null, found: false }, now)
  sqlite
    .prepare('UPDATE goal_rounds SET orders_n = ? WHERE goal_id = ? AND round = ?')
    .run(n, goalId, goal.round)
  sqlite
    .prepare(
      "UPDATE goal_parts SET agent_id = ?, state = 'working', waits_for = NULL, changed = 0, commit_id = NULL WHERE id = ?",
    )
    .run(orders.starts, first.id)
  const before = { parent: { ...first, agent_id: orders.starts }, to: first.agent_id }
  const id = addPart(sqlite, goal, { ...before, words: 'The goal, before they left', state: 'working' }, now) // prettier-ignore
  sqlite
    .prepare(
      `UPDATE goal_parts SET state = 'stopped', ended_at = ?, changed = ?, commit_id = ? WHERE id = ?`,
    )
    .run(now, first.changed, first.commit_id, id)
  return { events: [goalEvent(goal)], partId: first.id }
}

/** After "Go on" or a restart, in the middle of a round. */
export function goOnWithRound(sqlite: DatabaseSync, goalId: string, now: string) {
  const goal = goalRow(sqlite, goalId)
  if (goal.state !== 'waiting' || !roundOpen(sqlite, goal)) throw mistake('no round waits')
  updateGoal(sqlite, goalId, { state: 'running' }, now)
  return [goalEvent(goal)]
}

/** Pauses when these two go round in a circle. Asked for each of several parts before the first is given: all are given, or none. */
export function pauseInCircle(
  sqlite: DatabaseSync,
  goalId: string,
  { from, to }: { from: string; to: string },
  now: string,
): DomainEventDraft[] | null {
  const goal = running(sqlite, goalId)
  const giver = openPart(sqlite, goal, from).agent_id
  if (inVain(sqlite, goal, giver, to) < CIRCLE) return null
  const known = agentsOf(sqlite, goalId)
  const name = (id: string) => known.find(({ agentId }) => agentId === id)?.name ?? id
  const note = `${name(giver)} asked ${name(to)} ${CIRCLE} times with nothing new.`
  return pauseGoal(sqlite, goalId, { reason: 'brake', note }, now)
}

/** One agent gives a part to another one of the list. It waits until the runner lets it work. */
export function givePart(
  sqlite: DatabaseSync,
  goalId: string,
  { from, to, words }: { from: string; to: string; words: string },
  now: string,
): Given {
  const goal = running(sqlite, goalId)
  const parent = openPart(sqlite, goal, from)
  if (parent.own === 1) throw mistake('a sub-agent speaks through its agent')
  const { agents } = onTheList(ordersInForce(sqlite, goal).orders, agentsOf(sqlite, goalId))
  const receiver = agents.find(({ agentId }) => agentId === to)
  if (!receiver) return no('not_listed')
  if (to === parent.agent_id) return no('own_work')
  if (parent.depth >= MAX_DEPTH) return no('too_deep')
  if (partsOfRound(sqlite, goalId, goal.round).filter(isOpenPart).length >= MAX_OPEN_PARTS)
    return no('too_many')
  const circle = pauseInCircle(sqlite, goalId, { from, to }, now)
  if (circle) return no('brake', circle)
  const partId = addPart(sqlite, goal, { parent, to, words, state: 'waits' }, now)
  return { events: [goalEvent(goal)], refused: null, partId }
}

/** What the program tells of a sub-agent of its own: shown in the tree, given by nobody. */
export function noteOwnPart(
  sqlite: DatabaseSync,
  goalId: string,
  { of, id, words }: { of: string; id: string; words: string },
  now: string,
): DomainEventDraft[] {
  const goal = running(sqlite, goalId)
  const parent = openPart(sqlite, goal, of)
  if (parent.depth >= MAX_DEPTH) return []
  const part = { parent, to: parent.agent_id, words, state: 'working', own: true, id }
  addPart(sqlite, goal, part, now)
  return [goalEvent(goal)]
}

/** Where a part works, and whether it works or waits for somebody. */
export function setPart(
  sqlite: DatabaseSync,
  goalId: string,
  partId: string,
  set: {
    state: 'waits' | 'working'
    waitsFor?: string | undefined
    session?: string | undefined
    copy?: string | undefined
    chat?: { roomId: string; jobId: string | null } | undefined
  },
): DomainEventDraft[] {
  const goal = running(sqlite, goalId)
  openPart(sqlite, goal, partId)
  sqlite
    .prepare(
      `UPDATE goal_parts SET state = ?, waits_for = ?, session_id = COALESCE(?, session_id),
         work_copy = COALESCE(?, work_copy), work_room_id = COALESCE(?, work_room_id),
         work_job_id = COALESCE(?, work_job_id) WHERE id = ?`,
    )
    .run(
      ...[set.state, set.state === 'waits' ? (set.waitsFor ?? null) : null, set.session ?? null],
      ...[set.copy ?? null, set.chat?.roomId ?? null, set.chat?.jobId ?? null, partId],
    )
  return [goalEvent(goal)]
}

/** Where the goal's work comes together. */
export function setGoalCopy(
  sqlite: DatabaseSync,
  goalId: string,
  { branch, copy }: { branch: string; copy: string },
  now: string,
): void {
  // It is made before the first round, and may be ready after a Stop.
  if (goalRow(sqlite, goalId).state === 'filling') throw mistake('the goal was not started')
  updateGoal(sqlite, goalId, { branch, work_copy: copy }, now)
}

/** Once more after a restart. Tells how often now. */
export function countRestart(sqlite: DatabaseSync, partId: string): number {
  const row = sqlite
    .prepare('UPDATE goal_parts SET restarts = restarts + 1 WHERE id = ? RETURNING restarts AS n')
    .get(partId) as { n: number } | undefined
  if (!row) throw mistake('no such part')
  return row.n
}

/** Also while the goal is paused: what was at work comes to its end. */
export function endPart(
  sqlite: DatabaseSync,
  goalId: string,
  partId: string,
  ended: {
    state: 'done' | 'failed' | 'stopped'
    result: string | null
    /** The state of the files after its change; null: it changed nothing. */
    commit: string | null
    /** It brought something new without a change. */
    found: boolean
  },
  now: string,
): DomainEventDraft[] {
  const goal = goalRow(sqlite, goalId)
  if (goal.state === 'ended') return []
  openPart(sqlite, goal, partId)
  sqlite
    .prepare(
      // Who changed something stays who changed something, also when the time cuts the part.
      `UPDATE goal_parts SET state = ?, waits_for = NULL, result = ?, commit_id = COALESCE(?, commit_id),
         changed = max(changed, ?), ended_at = ? WHERE id = ?`,
    )
    .run(ended.state, ended.result, ended.commit, ended.commit === null ? 0 : 1, now, partId)
  if (ended.commit !== null)
    updateGoal(sqlite, goalId, { commit_id: ended.commit, news: goal.news + 1 }, now)
  else if (ended.found) updateGoal(sqlite, goalId, { news: goal.news + 1 }, now)
  return [goalEvent(goal)]
}

/**
 * What was found of a line. `by` null: Score ran its command; else the part of the agent that looked. Whether it is a tick or
 * only the word of somebody about their own work is read from the parts, not told here.
 */
export function tickLine(
  sqlite: DatabaseSync,
  goalId: string,
  tick: { lineId: string; by: string | null; met: boolean; commit: string; note: string | null },
  now: string,
): Said {
  const goal = running(sqlite, goalId)
  const line = ordersInForce(sqlite, goal).orders.doneWhen.find(({ id }) => id === tick.lineId)
  if (!line) throw mistake('no such line')
  if ((line.kind === 'command') !== (tick.by === null))
    throw mistake('a command is run by Score, anything else is seen by an agent')
  // Looked at before the last change: it says nothing of now.
  if (tick.commit !== goal.commit_id) return { events: [], refused: 'over' }
  const agent = tick.by === null ? null : openPart(sqlite, goal, tick.by).agent_id
  const before = newestTick(sqlite, goalId, line.id)
  sqlite
    .prepare(
      `INSERT INTO goal_ticks (goal_id, round, line_id, kind, words, commit_id, agent_id, met, note, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[goalId, goal.round, line.id, line.kind, line.words, tick.commit, agent],
      ...[tick.met ? 1 : 0, tick.note, now],
    )
  const same =
    before?.words === line.words && before.kind === line.kind && before.met === Number(tick.met)
  if (!same) updateGoal(sqlite, goalId, { news: goal.news + 1 }, now)
  return { events: [goalEvent(goal)], refused: null }
}

export function endRound(sqlite: DatabaseSync, goalId: string, now: string): DomainEventDraft[] {
  const goal = running(sqlite, goalId)
  if (partsOfRound(sqlite, goalId, goal.round).some(isOpenPart))
    throw mistake('something of this round still works or waits')
  sqlite
    .prepare(
      'UPDATE goal_rounds SET ended_at = ? WHERE goal_id = ? AND round = ? AND ended_at IS NULL',
    )
    .run(now, goalId, goal.round)
  return [goalEvent(goal)]
}

/**
 * Met only when each line is, and not while a change of the card waits: what it says now was not looked at yet, so the next
 * round comes first (`changeWaits`). A line is ticked by somebody else or by a command, or said by who did the work,
 * which the card shows.
 */
export function finishGoal(
  sqlite: DatabaseSync,
  goalId: string,
  { met, note }: { met: boolean; note: string | null },
  now: string,
): DomainEventDraft[] {
  const goal = running(sqlite, goalId)
  if (met && changeWaits(sqlite, goal))
    throw mistake('a change of the card waits for the next round')
  const lines = lineViews(sqlite, goal, ordersInForce(sqlite, goal), agentsOf(sqlite, goalId))
  if (met && lines.some(({ state }) => state !== 'met' && state !== 'says'))
    throw mistake('a line isn’t met')
  closeWork(sqlite, goalId, now)
  const outcome = met ? ('met' as const) : ('not_met' as const)
  updateGoal(sqlite, goalId, { state: 'ended', ended_at: now, outcome, end_note: note }, now)
  return [goalEvent(goal), ...closeChatAfter(sqlite, goal.job_id, now)]
}
