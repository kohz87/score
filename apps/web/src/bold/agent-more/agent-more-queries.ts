import type { AgentDetail } from '@score/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { agentCan } from '../agent-page/engine-sections.ts'

/** The display name and the role line; a Score agent's are in its profile (RT.R2-8), the others' in Hermes. */
export function useSaveAgentDetails(agent: AgentDetail) {
  const client = useQueryClient()
  const path = `agents/${encodeURIComponent(agent.id)}${agentCan(agent, 'ownProviders') ? '/profile' : ''}`
  return useMutation({
    // The answer isn't read: both lists are asked again.
    mutationFn: (details: { name: string; role: string }) =>
      apiFetch(path, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': newId() },
        body: JSON.stringify(details),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['team', 'detail', agent.id] })
      void client.invalidateQueries({ queryKey: ['team', 'agents'] })
    },
  })
}
