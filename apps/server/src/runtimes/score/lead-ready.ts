import type { DatabaseSync } from 'node:sqlite'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import { agentIsStopping } from './tool-rows.ts'
import { TurnError, type ProviderFor } from './types.ts'

/**
 * Why a Score agent can't lead a job now, or null. It needs no MCP access and no token: the job itself gives it the right to
 * lead. Whether the vendor still has the model is only known when it is asked.
 */
export function leadProblem(
  sqlite: DatabaseSync,
  agentId: string,
  provider: ProviderFor,
): string | null {
  const agent = getScoreAgent(sqlite, agentId)
  if (!agent) return 'The lead was removed.'
  if (agent.model.model.trim() === '') return 'The lead has no model.'
  try {
    // Made and thrown away: making one asks for the key, and nothing is sent.
    provider(agent.model.providerId)
  } catch (error) {
    if (!(error instanceof TurnError)) throw error
    return error.code === 'provider_removed'
      ? 'The lead’s provider was removed.'
      : 'The lead’s provider has no usable key.'
  }
  return agentIsStopping(sqlite, agentId)
    ? 'The last command of the lead is still being stopped.'
    : null
}
