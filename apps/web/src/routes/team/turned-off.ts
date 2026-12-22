import type { AgentSummary, CodingAgent } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { codingAgentsQuery } from './coding-agent-queries.ts'

// RT.E1: which agents' engines this server has turned off. Only the server says so (`cli.state`), with its own sentence
// (`cli.problem`): the app keeps no list of engines of its own. While the list is unread, nothing is called turned off.

export function turnedOffReason(coding: CodingAgent | undefined): string | null {
  return coding?.cli.state === 'not_supported' ? (coding.cli.problem ?? 'Turned off') : null
}

const isCoding = (agent: Pick<AgentSummary, 'runtime'>) =>
  Boolean(agent.runtime && agent.runtime !== 'hermes')

/** The server's sentence for each turned-off agent among these. Reads nothing when none of them is a coding agent. */
export function useTurnedOffReasons(
  agents: readonly Pick<AgentSummary, 'runtime'>[],
): ReadonlyMap<string, string> {
  const list = useQuery({ ...codingAgentsQuery, enabled: agents.some(isCoding) })
  return useMemo(
    () =>
      new Map(
        (list.data ?? []).flatMap((item) => {
          const reason = turnedOffReason(item)
          return reason ? [[item.id, reason] as const] : []
        }),
      ),
    [list.data],
  )
}

/** The ids of the turned-off agents among these. */
export function useTurnedOffAgents(
  agents: readonly Pick<AgentSummary, 'runtime'>[],
): ReadonlySet<string> {
  const reasons = useTurnedOffReasons(agents)
  return useMemo(() => new Set(reasons.keys()), [reasons])
}

export function useTurnedOff(agent: Pick<AgentSummary, 'id' | 'runtime'> | undefined): boolean {
  return useTurnedOffAgents(agent ? [agent] : []).has(agent?.id ?? '')
}
