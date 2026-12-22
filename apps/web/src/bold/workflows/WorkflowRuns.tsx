import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { orchestrationsQuery } from '../../routes/orchestrations/orchestration-queries.ts'
import { workflowRunsQuery } from '../../routes/workflows/workflow-queries.ts'
import { WorkflowsHeader } from './WorkflowsHeader.tsx'
import { runRows, took, type RunRow } from './runs-model.ts'

// RT.U1-3: the Runs view of Workflows. Columns: Workflow, Status, Started, Took, Open. No run number and no cost.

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
        <span className={`bold-wfp-chip bold-wfp-chip-${row.tone}`}>{row.status}</span>
      </td>
      <td>{started}</td>
      <td>{took(row.startedAt, row.endedAt, now)}</td>
      <td className="bold-wfp-open">
        <Link to={row.to} aria-label={`Open ${row.name}, ${started}`}>
          Open
        </Link>
      </td>
    </tr>
  )
}

export function WorkflowRuns() {
  const workflowState = useStreamQuery(workflowRunsQuery)
  const leadState = useStreamQuery(orchestrationsQuery)
  const failed = workflowState.status === 'error' || leadState.status === 'error'
  const pending = workflowState.status === 'pending' || leadState.status === 'pending'
  const rows = runRows(workflowState.data ?? [], leadState.data ?? [])
  const now = new Date()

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
    body = <p className="bold-wfp-note">No runs yet. Start one with Run now in Designer.</p>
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
