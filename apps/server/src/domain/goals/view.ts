import type { GoalView } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { lineViews } from './lines.ts'
import { goalAgents, onTheList } from './orders.ts'
import { NO_RUNNER, type GoalServices } from './seam.ts'
import { goalRow, newestOrders, ordersInForce, partsOfRound } from './store.ts'

/** Everything that the card, the strip and the tree show. */
export function goalView(sqlite: DatabaseSync, id: string, services: GoalServices): GoalView {
  const goal = goalRow(sqlite, id)
  const known = goalAgents(sqlite)
  const card = newestOrders(sqlite, id)
  const inForce = ordersInForce(sqlite, goal)
  const { agents, unknown } = onTheList(card.orders, known)
  const nameOf = (agentId: string) =>
    known.find((agent) => agent.agentId === agentId)?.name ?? agentId
  return {
    ...{ id, roomId: goal.room_id, jobId: goal.job_id, messageId: goal.message_id },
    ...{ version: goal.version, state: goal.state, orders: card.orders, agents, unknown },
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
      commands: services.commands?.(sqlite, card.orders.starts) ?? [],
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
