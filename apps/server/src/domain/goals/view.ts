import type { GoalView, StartedGoal } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { readAgent } from '../agents.ts'
import { lineViews } from './lines.ts'
import { nameOf as nameFor } from '../plain-names.ts'
import { roomView } from './in-room.ts'
import { agentsOf, copyOf, onTheList } from './orders.ts'
import { NO_RUNNER, type GoalServices } from './seam.ts'
import { STARTED } from './at-work.ts'
import { GOAL_AGENT, goalRow, newestOrders, ordersInForce, partsOfRound, roomOfGoal } from './store.ts' // prettier-ignore

/** The goals that were started and haven't ended, oldest first. */
export function startedGoals(sqlite: DatabaseSync): StartedGoal[] {
  const rows = sqlite
    .prepare(
      `SELECT g.id, ${GOAL_AGENT} AS agent FROM goals g JOIN rooms r ON r.id = g.room_id
       WHERE ${STARTED} AND agent IS NOT NULL ORDER BY g.started_at, g.id`,
    )
    .all() as { id: string; agent: string }[]
  return rows.flatMap(({ id, agent }) => {
    const { room_id, job_id, state, paused_at, pause_reason, pause_note } = goalRow(sqlite, id)
    if (state === 'filling' || state === 'ended') return []
    return [
      {
        ...{ id, roomId: room_id, jobId: job_id, agentId: agent, state },
        name: readAgent(sqlite, agent)?.name ?? agent,
        room: roomOfGoal(sqlite, { room_id })?.name ?? null,
        text: newestOrders(sqlite, id).orders.text.trim().split('\n')[0]!,
        paused:
          paused_at && pause_reason
            ? { reason: pause_reason, note: pause_note, at: paused_at }
            : null,
      },
    ]
  })
}

/** Everything that the card, the strip and the tree show. */
export function goalView(sqlite: DatabaseSync, id: string, services: GoalServices): GoalView {
  const goal = goalRow(sqlite, id)
  const known = agentsOf(sqlite, id)
  const card = newestOrders(sqlite, id)
  const inForce = ordersInForce(sqlite, goal)
  const { agents, unknown } = onTheList(card.orders, known, goal.gone)
  const nameOf = (agentId: string) =>
    known.find((agent) => agent.agentId === agentId)?.name ?? nameFor(sqlite, agentId)
  // Whoever has left isn't on it, unless the person writes their name again.
  const added = card.orders.added.filter((one) => !goal.gone.some(({ agentId }) => agentId === one))
  const copy = copyOf(sqlite, goal)
  return {
    ...{ id, roomId: goal.room_id, jobId: goal.job_id, messageId: goal.message_id },
    ...{ version: goal.version, state: goal.state, agents, unknown },
    ...{ orders: { ...card.orders, added }, room: roomView(sqlite, goal, known) },
    changed: goal.state !== 'ended' && card.n !== inForce.n,
    ...{ round: goal.round, end: inForce.orders.end },
    lines: lineViews(sqlite, goal, inForce, known),
    parts: partsOfRound(sqlite, id, goal.round).map((part) => ({
      ...{ id: part.id, parentId: part.parent_id, agentId: part.agent_id },
      ...{ name: nameOf(part.agent_id), own: part.own === 1, words: part.words },
      ...{ state: part.state, waitsFor: part.waits_for && nameOf(part.waits_for) },
      chat: part.work_room_id ? { roomId: part.work_room_id, jobId: part.work_job_id } : null,
    })),
    startedAt: goal.started_at,
    paused:
      goal.paused_at && goal.pause_reason
        ? { reason: goal.pause_reason, note: goal.pause_note, at: goal.paused_at }
        : null,
    ended:
      goal.ended_at && goal.outcome
        ? { outcome: goal.outcome, note: goal.end_note, at: goal.ended_at }
        : null,
    offers: {
      agents: known,
      commands: services.commands?.(sqlite, card.orders.starts, goal.job_id, copy) ?? [],
      commandsIn: services.commandsIn?.(sqlite, card.orders.starts, goal.job_id, copy) ?? null,
      screens: Object.fromEntries(
        known.flatMap(({ agentId }) => {
          const has = services.screens?.(sqlite, agentId) ?? []
          return has.length ? [[agentId, has]] : []
        }),
      ),
      limit: agents.some(({ agentId }) => services.reportsLimit?.(sqlite, agentId) === true),
      draft: services.drafter !== undefined,
      noStart: services.runner ? null : NO_RUNNER,
    },
  }
}
