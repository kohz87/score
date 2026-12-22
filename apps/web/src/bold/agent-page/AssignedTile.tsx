import type { AgentDetail } from '@score/contract'
import { Link } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { useAgentAssigned } from '../assigned/assigned-queries.ts'
import {
  assignedCounts,
  assignedNames,
  assignedTasks,
  assignedWords,
} from '../assigned/assigned-model.ts'
import { allTasksQuery } from '../room/task-queries.ts'

/**
 * Work's read-only "Assigned" line (decision 183): the scheduled jobs, workflow steps and open tasks set to this agent.
 * Nothing is edited here; Open schedules and New schedule go to Workflows › Scheduled.
 */
export function AssignedTile({ agent }: { agent: AgentDetail }) {
  const assigned = useAgentAssigned(agent.id)
  const tasksState = useStreamQuery(allTasksQuery)
  const pending = assigned.isPending || tasksState.status === 'pending'
  const failed = assigned.isError || tasksState.status === 'error'
  const tasks = assignedTasks(tasksState.data?.tasks ?? [], agent.id)
  const counts = assigned.data ? assignedCounts(assigned.data, tasks) : null
  const names = assigned.data ? assignedNames(assigned.data) : []
  return (
    <section
      className="bold-agent-summary bold-agent-tile bold-assigned-tile"
      aria-labelledby="agent-assigned-title"
    >
      <h3 id="agent-assigned-title">Assigned</h3>
      {pending && <p className="small muted">Loading what’s assigned…</p>}
      {failed && <p className="small muted">Couldn’t load what’s assigned.</p>}
      {!pending && !failed && counts && (
        <>
          <div className="bold-agent-summary-text">
            {assignedWords(counts)}
            {names.length > 0 && <p>{names.join(' · ')}</p>}
          </div>
          <p className="bold-assigned-links">
            <Link
              className="link"
              to={`/b/workflows/scheduled?agent=${encodeURIComponent(agent.id)}`}
            >
              Open schedules
            </Link>
            <Link
              className="link"
              to={`/b/workflows/scheduled?new=1&agent=${encodeURIComponent(agent.id)}`}
            >
              New schedule
            </Link>
          </p>
        </>
      )}
    </section>
  )
}
