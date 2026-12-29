import { GOAL_TURNS_EACH } from '@score/contract'
import type { ExchangeAction } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { quote } from '../../exchanges/agent-quote.ts'
import { nameOf } from '../../plain-names.ts'
import { agentsOf, onTheList } from '../orders.ts'
import { isOpenPart, newestOrders, ordersInForce, partsOfRound, timeIsOver, type GoalRow, type PartRow } from '../store.ts' // prettier-ignore
import { lastStepOf, stepsOf, turnsDone } from './store.ts'
import { short, withoutBlocks } from './words.ts'

// How long a round may be, and what of it isn't done when it ends (decision 257). A round has two turns for each agent on the card, all
// taken together, so the card can say how many turns its rounds mean at most. What is open then is told at the beginning of the next.

export type Giving = Extract<ExchangeAction, { action: 'ask' | 'review' | 'handoff' }>
export const gives = (action: ExchangeAction): action is Giving =>
  action.action === 'ask' || action.action === 'review' || action.action === 'handoff'
export const textOf = (action: Giving): string =>
  action.action === 'ask' ? action.question : action.note

/** Whoever leaves in the middle of a round, or gives it to somebody else, doesn't make it shorter for the others; the next one is. */
function turnsOf(sqlite: DatabaseSync, goal: GoalRow): number {
  const before = goal.gone.filter(({ round }) => round < goal.round)
  const known = agentsOf(sqlite, goal.id, before)
  const { agents } = onTheList(ordersInForce(sqlite, goal).orders, known)
  const had = givenIn(sqlite, goal).map((part) => part.agent_id)
  return GOAL_TURNS_EACH * new Set([...agents.map(({ agentId }) => agentId), ...had]).size
}

/** No round comes after this one, as the card stands. */
export function isLast(sqlite: DatabaseSync, goal: GoalRow, now: string): boolean {
  const { end } = newestOrders(sqlite, goal.id).orders
  return end.kind === 'rounds' ? goal.round >= end.rounds : timeIsOver(sqlite, goal.id, now)
}
/** Nobody gets another turn in it. What is open then goes to the next round, or is named at the end of the goal. */
export const roundIsFull = (sqlite: DatabaseSync, goal: GoalRow): boolean =>
  turnsDone(sqlite, goal) >= turnsOf(sqlite, goal)

/**
 * In the last round nothing should stay open, so its last turns are for what comes back: `more` parts are given only when there are
 * turns for them and for everybody who then has to go on, up to the agent who starts.
 */
export const fitsLastRound = (
  sqlite: DatabaseSync,
  goal: GoalRow,
  { depth }: Pick<PartRow, 'depth'>,
  more: number,
  now: string,
): boolean =>
  !isLast(sqlite, goal, now) || turnsDone(sqlite, goal) + more + depth + 1 <= turnsOf(sqlite, goal)

/** What the agent was asked, whole. */
function askedOf(sqlite: DatabaseSync, part: PartRow): string {
  for (const step of part.parent_id === null ? [] : stepsOf(sqlite, part.parent_id)) {
    const at = step.given.indexOf(part.id)
    const action = at < 0 ? undefined : (step.actions ?? []).filter(gives)[at]
    if (action) return textOf(action)
  }
  return part.words
}

/** What of these parts came back or didn't, in words for the agent who starts the next round. */
function told(sqlite: DatabaseSync, all: readonly PartRow[], parts: readonly PartRow[]): string[] {
  return parts.map((part) => {
    const giver = all.find(({ id }) => id === part.parent_id)
    const [from, to] = [nameOf(sqlite, giver?.agent_id ?? null), nameOf(sqlite, part.agent_id)]
    const asked = askedOf(sqlite, part)
    if (part.state === 'done')
      return `${from} gave ${to} a part, and this came back.\n\n${quote(to, part.result ?? '')}`
    const has = isOpenPart(part)
      ? lastStepOf(sqlite, part.id)
        ? `${to} isn’t done with a part from ${from}.`
        : `${to} hasn’t begun with a part from ${from}.`
      : `${to} did not finish a part from ${from}.`
    return `${has}\n\n${quote(from, asked)}`
  })
}
const givenIn = (sqlite: DatabaseSync, goal: GoalRow) =>
  partsOfRound(sqlite, goal.id, goal.round).filter(({ own }) => own === 0)

/** Results that nobody has read yet, and parts that aren't done. */
function openParts(sqlite: DatabaseSync, goal: GoalRow): PartRow[] {
  const all = givenIn(sqlite, goal)
  const unread = all.filter(isOpenPart).flatMap(({ id }) => lastStepOf(sqlite, id)?.given ?? [])
  return all.filter(
    (part) => part.parent_id !== null && (isOpenPart(part) || unread.includes(part.id)),
  )
}
export const openWork = (sqlite: DatabaseSync, goal: GoalRow): string[] =>
  told(sqlite, givenIn(sqlite, goal), openParts(sqlite, goal))
/** The same for the person, a few words each. */
export const openNames = (sqlite: DatabaseSync, goal: GoalRow): string[] =>
  openParts(sqlite, goal).map((part) => {
    const [name, words] = [nameOf(sqlite, part.agent_id), short(askedOf(sqlite, part), 80)]
    return part.state === 'done' ? `${name}’s answer to “${words}”` : `${name}’s part “${words}”`
  })

/** All that the round has brought so far, for an agent that takes it over in the middle. */
export function workSoFar(sqlite: DatabaseSync, goal: GoalRow): string[] {
  const all = givenIn(sqlite, goal)
  const first = all.find(({ parent_id }) => parent_id === null)
  const said = first ? stepsOf(sqlite, first.id).filter(({ status }) => status === 'completed') : []
  const last = withoutBlocks(said.at(-1)?.reply ?? '')
  return [
    ...(first && last ? [quote(nameOf(sqlite, first.agent_id), last)] : []),
    ...told(
      sqlite,
      all,
      all.filter(({ parent_id }) => parent_id !== null),
    ),
  ]
}
