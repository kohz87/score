import { AgentSummarySchema, type AgentDetail } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { engineOf, isLeftInHermes } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'

const Row = z.object({
  agent_id: z.string(),
  incarnation_id: z.uuid(),
  state: AgentSummarySchema.shape.lifecycle.unwrap().shape.state,
  operation_id: z.uuid().nullable(),
  display_name: z.string().nullable(),
})
export function lifecycleOf(sqlite: DatabaseSync, id: string) {
  const row = sqlite.prepare('SELECT * FROM agent_lifecycle WHERE agent_id = ?').get(id)
  return row ? Row.parse(row) : null
}
export function agentPausedAt(sqlite: DatabaseSync, id: string): string | null {
  const row = sqlite.prepare('SELECT paused_at FROM agent_pauses WHERE agent_id = ?').get(id)
  return row ? z.object({ paused_at: z.string() }).parse(row).paused_at : null
}
// "Pause <agent>" shows as the paused status until Resume, even while the agent is offline (the hold is durable and
// Resume must stay reachable); a half-set-up or removed agent keeps its own status.
export function applyLifecycle(sqlite: DatabaseSync, agent: AgentDetail): AgentDetail {
  // Every projection and event passes here, so none can carry an engine other than the one that would run the agent.
  const next = applyLifecycleRow(sqlite, { ...agent, engine: engineOf(sqlite, agent.id) })
  if (
    (next.lifecycle && next.lifecycle.state !== 'ready') ||
    agentPausedAt(sqlite, agent.id) === null
  )
    return next
  return { ...next, status: 'paused', activity: 'Paused' }
}
/** For an agent without a row of its own. Always the same, so that a poll finds nothing new to tell. */
const NO_INCARNATION = '00000000-0000-4000-8000-000000000000'
/** Left in Hermes: its projection stays, for its name in old chats, and says "removed" whatever a poll of Hermes brings. */
function asLeft(sqlite: DatabaseSync, agent: AgentDetail): AgentDetail {
  const row = lifecycleOf(sqlite, agent.id)
  return {
    ...agent,
    ...{ name: row?.display_name ?? agent.name, served: false, status: 'offline' },
    activity: 'Left in Hermes',
    lifecycle: {
      ...{ state: 'removed', operationId: null },
      incarnationId: row?.incarnation_id ?? NO_INCARNATION,
    },
  }
}
function applyLifecycleRow(sqlite: DatabaseSync, agent: AgentDetail): AgentDetail {
  if (isLeftInHermes(sqlite, agent.id)) return asLeft(sqlite, agent)
  const row = lifecycleOf(sqlite, agent.id)
  if (!row) return agent
  const ready = row.state === 'ready'
  return {
    ...agent,
    name: row.display_name ?? agent.name,
    lifecycle: {
      state: row.state,
      incarnationId: row.incarnation_id,
      operationId: row.operation_id,
    },
    ...(!ready
      ? ({
          served: false,
          status: 'offline',
          activity: {
            setting_up: 'Setting up',
            deleting: 'Deleting',
            needs_attention: 'Needs attention',
            removed: 'Removed',
            ready: null,
          }[row.state],
        } as const)
      : {}),
  }
}
export function agentAdmits(sqlite: DatabaseSync, id: string): boolean {
  const row = lifecycleOf(sqlite, id)
  return (!row || row.state === 'ready') && !isLeftInHermes(sqlite, id)
}
/** Why a left agent takes no work; the code tells the queue not to ask again. */
export const leftInHermes = (): HttpError => {
  const notice = 'This agent was left in Hermes.'
  return new HttpError(422, 'agent_removed', notice, { notice })
}
export function assertAgentAdmits(sqlite: DatabaseSync, id: string): void {
  if (isLeftInHermes(sqlite, id)) throw leftInHermes()
  if (!agentAdmits(sqlite, id))
    throw new HttpError(
      409,
      'conflict',
      'This agent isn’t ready for new work yet. Wait a moment and try again.',
    )
}
