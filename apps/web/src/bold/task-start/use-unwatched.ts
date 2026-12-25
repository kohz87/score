import { isPersonalRuntime, type TaskSummary } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { codingAgentsQuery } from '../../routes/team/coding-agent-queries.ts'
import { startsAlone, type StartsAlone } from './starts-alone.ts'
import type { StartForm } from './start-form.ts'

/**
 * Why this agent can't take the task as it is to start: it works only while the person asks it to, and nobody would. Null: it can.
 * The server refuses it as well.
 */
export function useStartStop(
  agentId: string,
  form: StartForm,
  tasks: readonly TaskSummary[],
): StartsAlone | null {
  const agent = useQuery({ ...codingAgentsQuery, retry: false }).data?.find(
    ({ id }) => id === agentId,
  )
  if (!agent || !isPersonalRuntime(agent.runtime)) return null
  const alone = startsAlone(form, tasks)
  return alone?.how === 'schedule' && agent.maySchedule ? null : alone
}
