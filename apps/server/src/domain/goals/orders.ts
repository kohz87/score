import { goalMentions, type GoalAgent, type GoalOrders } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { engineOf, isCodingId, ownAgentIds } from '../../engines/engine-of.ts'
import { DRIVERS } from '../../runtimes/coding/drivers.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { readAgent } from '../agents.ts'
import { nameOf } from '../plain-names.ts'
import type { GoalServices } from './seam.ts'
import { findGoal, roomOfGoal, type GoalRow, type Gone } from './store.ts'

// What the card says, read: who is on the list, and whether it can be worked by.

/** The agents that can work on a goal: Codex, Claude Code and those that Score runs itself. */
export const goalAgents = (sqlite: DatabaseSync) =>
  ownAgentIds(sqlite).flatMap((agentId) => {
    const engine = engineOf(sqlite, agentId)
    if (engine === null || !agentAdmits(sqlite, agentId)) return []
    const name = readAgent(sqlite, agentId)?.name ?? agentId
    return [{ agentId, name, label: engine in DRIVERS ? DRIVERS[engine as keyof typeof DRIVERS].label : 'Score' }] // prettier-ignore
  })
export type KnownAgents = ReturnType<typeof goalAgents>

const isIn = (list: readonly { agentId: string }[], id: string) => list.some(({ agentId }) => agentId === id) // prettier-ignore

/** Those that can work on this goal: in a room only coding agents, and nobody who has left it (decision 257). */
export function agentsOf(
  sqlite: DatabaseSync,
  goalId: string,
  gone: readonly Gone[] = findGoal(sqlite, goalId)?.gone ?? [],
): KnownAgents {
  const all = goalAgents(sqlite)
  const goal = findGoal(sqlite, goalId)
  if (!goal || !roomOfGoal(sqlite, goal)) return all
  return all.filter(({ agentId }) => isCodingId(sqlite, agentId) && !isIn(gone, agentId))
}

/** Whether a goal can begin in this agent's own chat. */
export const holdsGoals = (sqlite: DatabaseSync, agentId: string): boolean =>
  isCodingId(sqlite, agentId) && engineOf(sqlite, agentId) !== null

/** The list: who starts, those named with @ in the text, those added. Nobody else works on the goal. */
export function onTheList(
  orders: GoalOrders,
  known: KnownAgents,
  /** Who has left: a name in the text means nobody any more. */
  gone: readonly Gone[] = [],
): { agents: GoalAgent[]; unknown: string[] } {
  const names = new Map(known.map(({ agentId, name }) => [agentId, name]))
  const { mentions, unknownMentions } = goalMentions(orders.text, [...names.keys()])
  const ids = [...new Set([orders.starts, ...mentions, ...orders.added])]
  return {
    agents: ids
      .filter((agentId) => names.has(agentId))
      .map((agentId) => ({
        agentId,
        name: names.get(agentId)!,
        starts: agentId === orders.starts,
        named: mentions.includes(agentId),
        screen: orders.screens[agentId] ?? null,
      })),
    unknown: unknownMentions.filter((name) => !isIn(gone, name)),
  }
}

export const NOBODY_ON_IT = 'Nobody on the card can start it. Add an agent.'
/** In a room. */
export const cannotWork = (names: readonly string[]): string =>
  `${names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`} can’t work on a goal. Only Claude Code and Codex agents can.`

/** In a room anybody may take over, so its project is that of its copy, once there is one, and not that of who starts. */
export const copyOf = (sqlite: DatabaseSync, goal: GoalRow | null): string | undefined =>
  (goal && roomOfGoal(sqlite, goal) && goal.work_copy) || undefined

/** What isn't said: lines without words, and screens of agents who aren't on the list. */
export function tidied(orders: GoalOrders, known: KnownAgents): GoalOrders {
  const listed = onTheList(orders, known).agents.map(({ agentId }) => agentId)
  return {
    ...orders,
    screens: Object.fromEntries(Object.entries(orders.screens).filter(([id]) => listed.includes(id))), // prettier-ignore
    doneWhen: orders.doneWhen.filter(({ words }) => words.trim() !== ''),
  }
}

/** Why nobody can work by these orders, in a sentence for the person; null: they can. */
export function problemOf(
  sqlite: DatabaseSync,
  orders: GoalOrders,
  { services, goalId, gone, jobId, round, now }: { services: GoalServices; goalId?: string; gone?: readonly Gone[]; jobId: string; round: number; now: string }, // prettier-ignore
): string | null {
  const goal = goalId === undefined ? null : findGoal(sqlite, goalId)
  const known = goal ? agentsOf(sqlite, goal.id, gone ?? goal.gone) : goalAgents(sqlite)
  const { agents, unknown } = onTheList(orders, known, gone ?? goal?.gone)
  if (!orders.text.trim()) return 'Write what you want.'
  const other = goal && roomOfGoal(sqlite, goal) ? [...unknown, orders.starts, ...orders.added].find((id) => !isIn(known, id) && (readAgent(sqlite, id) ?? engineOf(sqlite, id)) !== null && !isCodingId(sqlite, id)) : undefined // prettier-ignore
  if (other !== undefined) return cannotWork([nameOf(sqlite, other)])
  if (unknown[0] !== undefined)
    return `There is no agent called @${unknown[0]} that can work on a goal.`
  // All that were on it have left the room.
  if (agents.length === 0 && goal && roomOfGoal(sqlite, goal)) return NOBODY_ON_IT
  if (!agents.some(({ starts }) => starts)) return 'Choose the agent that starts.'
  // Who has left was added once, and nobody has to take them off: the goal goes on without them.
  const left = gone ?? goal?.gone ?? []
  if (orders.added.some((id) => !isIn(left, id) && !isIn(agents, id)))
    return 'One of the agents is gone. Take it off the list.'
  if (new Set(orders.doneWhen.map(({ id }) => id)).size < orders.doneWhen.length)
    return 'Two lines are the same one. Reload the page.'
  if (orders.end.kind === 'rounds' && orders.end.rounds < round)
    return `Round ${round} has begun, so at least ${round}.`
  if (orders.end.kind === 'time' && orders.end.at <= now)
    return 'Choose a time that is still to come.'
  const commands = services.commands?.(sqlite, orders.starts, jobId, copyOf(sqlite, goal)) ?? []
  const line = orders.doneWhen.find(({ kind, words }) => kind === 'command' && !commands.includes(words)) // prettier-ignore
  if (line) return 'Score can’t run one of the commands under “Done when”.'
  const blind = agents.find(({ agentId, screen }) => screen && !(services.screens?.(sqlite, agentId) ?? []).includes(screen)) // prettier-ignore
  if (blind) return `${blind.name} has no such screen. You can turn one on on its page.`
  return null
}
