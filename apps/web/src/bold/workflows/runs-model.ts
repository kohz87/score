// RT.U1-3: the rows of the Runs view. A workflow run and a lead-decides run share one list; both come from the stream.
import type { OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import { boldRunLink } from '../bold-links.ts'
import { workflowNeedEntries } from '../room/run-safety-entries.ts'
import { runStatusText } from '../../routes/orchestrations/orch-model.ts'

export type RunRow = {
  id: string
  name: string
  status: string
  tone: 'ok' | 'bad' | 'wait' | 'quiet'
  startedAt: string
  endedAt: string | null
  to: string
}

type RunLike = Pick<
  WorkflowRunSummary,
  'id' | 'status' | 'pauseReason' | 'stuckSince' | 'briefId' | 'createdAt' | 'endedAt'
>

function rowFrom(run: RunLike, name: string, waiting: boolean): RunRow {
  const tone: RunRow['tone'] = waiting
    ? 'wait'
    : run.status === 'succeeded'
      ? 'ok'
      : run.status === 'failed'
        ? 'bad'
        : 'quiet'
  const isNamed = run.pauseReason === 'unreadable' || run.stuckSince
  return {
    id: run.id,
    name,
    status: waiting && !isNamed ? 'Needs you' : runStatusText(run),
    tone,
    startedAt: run.createdAt,
    endedAt: run.endedAt,
    to: boldRunLink(run.briefId),
  }
}

/** Every run, newest first (ties by id). An id in both lists is shown once, as the workflow run. */
export function runRows(
  workflows: readonly WorkflowRunSummary[],
  leads: readonly OrchestrationSummary[],
): RunRow[] {
  const rows = new Map<string, RunRow>()
  for (const lead of leads) rows.set(lead.id, rowFrom(lead, lead.title, lead.needsYou.length > 0))
  // A stopped or finished workflow run can still list a retry the server would refuse, so ask what still needs a person.
  for (const run of workflows)
    rows.set(run.id, rowFrom(run, run.workflowName, workflowNeedEntries(run).length > 0))
  return [...rows.values()].sort(
    (a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id),
  )
}

function minutesAndSeconds(ms: number): string {
  const total = Math.floor(ms / 1000)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
}

/** How long a run has taken: up to `now` while it has no end. "" when a date is unreadable; never negative. */
export function took(startedAt: string, endedAt: string | null, now: Date): string {
  const start = Date.parse(startedAt)
  const end = endedAt === null ? now.getTime() : Date.parse(endedAt)
  if (Number.isNaN(start) || Number.isNaN(end)) return ''
  return minutesAndSeconds(Math.max(0, end - start))
}
