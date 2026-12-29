import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { closeChatAfter } from '../chat-after.ts'
import { beginRound, CIRCLE, endPart, endRound, finishGoal, goOnWithRound, pauseGoal, replaceFirst } from '../door.ts' // prettier-ignore
import { leftWords } from '../in-room.ts'
import { lineViews, ownWork } from '../lines.ts'
import { agentsOf, onTheList } from '../orders.ts'
import type { GoalServices } from '../seam.ts'
import { changeIsOwed, changeWaits, closeWork, goalEvent, goalRow, isOpenPart, newestOrders, ordersInForce, partsOfRound, timeIsOver, updateGoal, type GoalRow } from '../store.ts' // prettier-ignore
import type { SavedPlace } from './place.ts'
import { workSoFar } from './open-work.ts'
import { membersAre } from './room.ts'
import { addStep, giveWordsBack, goalRoom, lastStepOf, newWord, openFor, putRoundEnd, readyNotes, takeWords, workOfGoal, wordsLeft } from './store.ts' // prettier-ignore
import { readSaid, roundInput, short, withoutBlocks } from './words.ts'

// How rounds begin and end, and when the goal is over (decision 241).

export const roundIsOpen = (sqlite: DatabaseSync, { id, round }: GoalRow): boolean =>
  sqlite
    .prepare('SELECT 1 FROM goal_rounds WHERE goal_id = ? AND round = ? AND ended_at IS NULL')
    .get(id, round) !== undefined

/** It began after the time was over, for a change that was saved before (`changeIsOwed`). */
const isExtra = (sqlite: DatabaseSync, { id, round }: GoalRow): boolean => {
  const { end } = newestOrders(sqlite, id).orders
  const row = sqlite
    .prepare('SELECT started_at FROM goal_rounds WHERE goal_id = ? AND round = ?')
    .get(id, round)
  return end.kind === 'time' && row !== undefined && String(row['started_at']) >= end.at
}
/** The time cuts the round in which it ends, and not the one that still came after it. */
export const roundIsLate = (sqlite: DatabaseSync, goal: GoalRow, now: string): boolean =>
  timeIsOver(sqlite, goal.id, now) && !isExtra(sqlite, goal)

/** After Start, "Go on" or a round: the goal waits or runs, and no round is open. */
export function nextRound(
  sqlite: DatabaseSync,
  goalId: string,
  { tree, services }: { tree: string; services: GoalServices },
  now: string,
): DomainEventDraft[] {
  const goal = goalRow(sqlite, goalId)
  if (roundIsOpen(sqlite, goal)) return goOnWithRound(sqlite, goalId, now)
  const begun = beginRound(sqlite, goalId, { commit: tree, services, now })
  if (begun.refused === 'over') return overBetweenRounds(sqlite, goal, now)
  if (begun.partId === null) return begun.events
  const open = openFor(sqlite, goalId, goalRow(sqlite, goalId).round)
  return [...begun.events, ...tellFirst(sqlite, goalId, begun.partId, { open }, now)]
}

/** Whether another agent starts by now than the one who has the first part of the round, and may. */
export const takesOver = (sqlite: DatabaseSync, goal: GoalRow): boolean => {
  const { starts } = newestOrders(sqlite, goal.id).orders
  const first = partsOfRound(sqlite, goal.id, goal.round).find(
    ({ parent_id }) => parent_id === null,
  )
  const hasLeft = goal.gone.some(({ agentId }) => agentId === first?.agent_id)
  return hasLeft && agentsOf(sqlite, goal.id).some(({ agentId }) => agentId === starts)
}
/** The one who takes over hears everything that the round has brought, and what the person wrote in it. */
export function replacePart(sqlite: DatabaseSync, goal: GoalRow, now: string): DomainEventDraft[] {
  const first = partsOfRound(sqlite, goal.id, goal.round).find(
    ({ parent_id }) => parent_id === null,
  )!
  const left = goal.gone.find(({ agentId }) => agentId === first.agent_id)!
  const open = [...openFor(sqlite, goal.id, goal.round), ...workSoFar(sqlite, goal)]
  giveWordsBack(sqlite, goal)
  const { events, partId } = replaceFirst(sqlite, goal.id, now)
  const after = leftWords(left)
  return [...events, ...tellFirst(sqlite, goal.id, partId, { open, after }, now)]
}

/** The first turn of the agent who starts the round, or takes it over. */
function tellFirst(
  sqlite: DatabaseSync,
  goalId: string,
  partId: string,
  { open, after = null }: { open: readonly string[]; after?: string | null },
  now: string,
): DomainEventDraft[] {
  const fresh = goalRow(sqlite, goalId)
  const inForce = ordersInForce(sqlite, fresh)
  const known = agentsOf(sqlite, goalId)
  const { agents } = onTheList(inForce.orders, known)
  const work = workOfGoal(sqlite, goalId)!
  const word = newWord(sqlite, goalId)
  const input = roundInput({
    ...{ round: fresh.round, orders: inForce.orders, copy: work.root !== null, word },
    ...{ leftBehind: work.left_behind, ready: readyNotes(work), open, after },
    lines: lineViews(sqlite, fresh, inForce, known),
    others: agents.filter(({ starts }) => !starts),
    words: takeWords(sqlite, goalId, now),
    last: isExtra(sqlite, fresh),
  })
  addStep(sqlite, { goalId, partId, agentId: inForce.orders.starts, input }, now)
  const room = sqlite.prepare('SELECT room_id FROM goal_rooms WHERE job_id = ?').get(work.job_id)
  const members = agents.map(({ agentId }) => agentId)
  return [...membersAre(sqlite, String(room!['room_id']), members, now)]
}

/** The end was reached while it was paused, so no round is there to end with it. */
function overBetweenRounds(sqlite: DatabaseSync, goal: GoalRow, now: string): DomainEventDraft[] {
  closeWork(sqlite, goal.id, now)
  const note = overNote(sqlite, goal, now)
  updateGoal(sqlite, goal.id, { state: 'ended', ended_at: now, outcome: 'not_met', end_note: note }, now) // prettier-ignore
  return [goalEvent(goal), ...closeChatAfter(sqlite, goal.job_id, now)]
}

/** The time that the person set is over: what is still open stops here, and the round ends with what there is. */
export function cutRound(sqlite: DatabaseSync, goalId: string, now: string): DomainEventDraft[] {
  const goal = goalRow(sqlite, goalId)
  sqlite
    .prepare("UPDATE goal_steps SET state = 'read' WHERE goal_id = ? AND state IN ('next', 'ended')")
    .run(goalId) // prettier-ignore
  return partsOfRound(sqlite, goalId, goal.round)
    .filter(isOpenPart)
    .flatMap(({ id }) => endPart(sqlite, goalId, id, { state: 'stopped', result: null, commit: null, found: false }, now)) // prettier-ignore
}

const overNote = (sqlite: DatabaseSync, goal: GoalRow, now: string): string =>
  [whyOver(sqlite, goal, now), ...stillOpen(sqlite, goal)].join(' ')
function whyOver(sqlite: DatabaseSync, goal: GoalRow, now: string): string {
  const { end } = newestOrders(sqlite, goal.id).orders
  if (timeIsOver(sqlite, goal.id, now))
    return `The time you set is over.${isExtra(sqlite, goal) ? ' Your change still had one round.' : ''}`
  return end.kind === 'rounds' ? `The ${end.rounds === 1 ? 'one round is' : `${end.rounds} rounds are`} used up.` : 'It is over.' // prettier-ignore
}
const NAMED = 5
/** No round comes that could go on with it, so the person hears what it is. */
function stillOpen(sqlite: DatabaseSync, goal: GoalRow): string[] {
  const open = workOfGoal(sqlite, goal.id)?.open
  const names = open?.round === goal.round + 1 ? open.names : []
  const more = names.length - NAMED
  const list = [...names.slice(0, NAMED), ...(more > 0 ? [`${more} more`] : [])].join(', ')
  return [
    ...(list ? [`Still open: ${list}.`] : []),
    // A time cuts whatever is under way, so it says nothing of the words.
    ...(newestOrders(sqlite, goal.id).orders.end.kind === 'rounds' &&
    wordsLeft(sqlite, goal.id).length > 0
      ? ['Nobody read what you wrote last.']
      : []),
  ]
}

/** Each of these commands failed in the last three rounds in which it ran, "Go on" being a new beginning. */
function failsAgain(sqlite: DatabaseSync, goal: GoalRow, after: number): string | null {
  const { orders } = ordersInForce(sqlite, goal)
  for (const line of orders.doneWhen) {
    if (line.kind !== 'command') continue
    const last = sqlite
      .prepare(
        `SELECT met FROM goal_ticks WHERE goal_id = ? AND line_id = ? AND words = ? AND n > ?
         ORDER BY n DESC LIMIT ${CIRCLE}`,
      )
      .all(goal.id, line.id, line.words, after)
    if (last.length === CIRCLE && last.every((tick) => tick['met'] === 0)) return line.words
  }
  return null
}

/** Nothing of the round works or waits, the files are committed and Score's commands have run: what now? */
export function roundOver(
  sqlite: DatabaseSync,
  goalId: string,
  saved: SavedPlace,
  now: string,
): DomainEventDraft[] {
  const goal = goalRow(sqlite, goalId)
  const known = agentsOf(sqlite, goalId)
  const inForce = ordersInForce(sqlite, goal)
  const newest = newestOrders(sqlite, goalId)
  const root = partsOfRound(sqlite, goalId, goal.round).find(({ parent_id }) => parent_id === null)
  const last = root ? lastStepOf(sqlite, root.id) : null
  const cut = root?.state === 'stopped'
  const said = readSaid(last?.reply ?? '', workOfGoal(sqlite, goalId)?.word ?? '')
  const nothingLeft = !cut && said.nothingLeft
  const words =
    said.words ||
    (cut
      ? 'Stopped in the middle.'
      : short(withoutBlocks(last?.reply ?? '').split('\n')[0] ?? '', 200)) || // prettier-ignore
    'No words about it.'
  putRoundEnd(sqlite, goal, { commit: saved.commit, words, files: saved.files.length + saved.filesLeft, nothingLeft, notSaved: saved.notSaved ?? [] }) // prettier-ignore
  const events = endRound(sqlite, goalId, now)
  const add = (more: DomainEventDraft[]) => [...events, ...more]

  const lines = lineViews(sqlite, goalRow(sqlite, goalId), inForce, known)
  const listed = onTheList(inForce.orders, known).agents.map(({ agentId }) => agentId)
  const own = ownWork(sqlite, goalId, listed)
  // Its own word is enough only when nobody is left who could look.
  const alone = listed.every((id) => own.has(id))
  const { trouble = null } = saved
  // What can't be committed isn't done.
  const met =
    trouble === null &&
    (lines.length
      ? lines.every(({ state }) => state === 'met' || (state === 'says' && alone))
      : nothingLeft)
  // A change of the card or words of the person that nobody has worked by yet: what was met isn't what they want now.
  const unread =
    wordsLeft(sqlite, goalId).length > 0 || openFor(sqlite, goalId, goal.round + 1).length > 0
  const { end, stopEarly } = newest.orders
  if (changeIsOwed(sqlite, goal, now)) return events
  const over =
    (end.kind === 'rounds' && goal.round >= end.rounds) || timeIsOver(sqlite, goalId, now)
  // At the end a change of who works or how long can't make it unmet; one of the words or lines does.
  const open = over ? changeWaits(sqlite, goal) : newest.n !== inForce.n
  if (met && !open && !unread && (stopEarly || over))
    return add(finishGoal(sqlite, goalId, { met: true, note: words }, now))
  if (over) {
    const note = [overNote(sqlite, goal, now), trouble].filter(Boolean).join(' ')
    return add(finishGoal(sqlite, goalId, { met: false, note }, now))
  }
  const command = failsAgain(sqlite, goal, workOfGoal(sqlite, goalId)?.brake_after ?? 0)
  if (command !== null) {
    sqlite
      .prepare('UPDATE goal_work SET brake_after = (SELECT max(n) FROM goal_ticks) WHERE goal_id = ?')
      .run(goalId) // prettier-ignore
    return add(pauseGoal(sqlite, goalId, { reason: 'brake', note: `“${short(command, 80)}” failed ${CIRCLE} rounds in a row.` }, now)) // prettier-ignore
  }
  return events
}
export { goalRoom }
