import type { AgentSummary, Reports, TaskSummary } from '@score/contract'
import { agentCan } from './agent-page/engine-sections.ts'
import { assignedTasks } from './assigned/assigned-model.ts'

export type AgentFigure = { label: string; value: number }

/**
 * The figures of an agent's card (RT.U1-7). One without data is left out, never shown as 0: a list still loading or
 * failed, an agent the week's report doesn't name, or tasks for an engine that takes none.
 */
export function agentFigures(
  agent: Pick<AgentSummary, 'id' | 'engine' | 'runtime'>,
  tasks: TaskSummary[] | undefined,
  week: Reports['byAgent'] | undefined,
): AgentFigure[] {
  const row = week?.find((item) => item.agentId === agent.id)
  const takesTasks = agentCan(agent, 'tasks')
  return [
    ...(tasks && takesTasks
      ? [{ label: 'open tasks', value: assignedTasks(tasks, agent.id).length }]
      : []),
    ...(row && takesTasks ? [{ label: 'done · 7d', value: row.finished }] : []),
    ...(row ? [{ label: 'runs · 7d', value: row.runs }] : []),
  ]
}
