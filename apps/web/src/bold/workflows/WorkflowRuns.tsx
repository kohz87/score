import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { orchestrationsQuery } from '../../routes/orchestrations/orchestration-queries.ts'
import { workflowRunsQuery } from '../../routes/workflows/workflow-queries.ts'
import { timeAgo } from '../../routes/knowledge/knowledge-paths.ts'
import { WorkflowsHeader } from './WorkflowsHeader.tsx'
import { runRows, took, type RunRow } from './runs-model.ts'

// RT.U1-3: the Runs view of Workflows. Columns: Workflow, Status, Started, Took, Open: the prototype's, without the
// run number and the cost, which a run's summary doesn't have.

function startedText(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function RunLine(props: { row: RunRow; now: Date }) {
  const { row, now } = props
  const started = startedText(row.startedAt)
  return (
    <tr>
      <td>{row.name}</td>
      <td>
        {row.tone === 'wait' ? (
          <span className="bold-wfp-chip bold-wfp-chip-wait" data-protected="inline-block">
            {row.status}
          </span>
        ) : (
          <span className={`bold-wfp-chip bold-wfp-chip-${row.tone}`}>{row.status}</span>
        )}
      </td>
      <td title={started}>{timeAgo(row.startedAt, now.getTime())}</td>
      <td className="bold-wfp-took">{took(row.startedAt, row.endedAt, now)}</td>
      <td className="bold-wfp-open">
        <Link className="btn sm ghost" to={row.to} aria-label={`Open ${row.name}, ${started}`}>
          Open
        </Link>
      </td>
    </tr>
  )
}

export function WorkflowRuns() {
  const workflowState = useStreamQuery(workflowRunsQuery)
  const leadState = useStreamQuery(orchestrationsQuery)
  // A refetch reads `pending` and a failed one `error` while the last list is still there: only a list never read counts.
  const unread = [workflowState, leadState].filter((state) => state.data === undefined)
  const failed = unread.some((state) => state.status === 'error')
  const pending = unread.some((state) => state.status === 'pending')
  const rows = runRows(workflowState.data ?? [], leadState.data ?? [])
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  let body: ReactNode
  if (failed) {
    body = (
      <p role="alert" className="bold-wfp-note">
        Couldn’t load the runs. Try again in a moment.
      </p>
    )
  } else if (pending) {
    body = (
      <p role="status" className="bold-wfp-note">
        Loading the runs…
      </p>
    )
  } else if (rows.length === 0) {
    body = (
      <div className="page-empty">
        <p>No runs yet. Start one with Run now in Designer.</p>
        <Link className="btn primary" to="/b/workflows">
          Open Designer
        </Link>
      </div>
    )
  } else {
    body = (
      <div className="bold-wfp-scroll">
        <table className="bold-wfp-table">
          <thead>
            <tr>
              <th scope="col">Workflow</th>
              <th scope="col">Status</th>
              <th scope="col">Started</th>
              <th scope="col">Took</th>
              <th scope="col">
                <span className="bold-wfp-sr">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <RunLine key={row.id} row={row} now={now} />
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className="bold-page bold-wfp-page" data-ui-page="workflows">
      <WorkflowsHeader />
      <div className="bold-wfp-view">{body}</div>
    </div>
  )
}
