import type { Job, OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import { orchestrationNeedEntries, workflowNeedEntries } from '../room/run-safety-entries.ts'

export type OrphanRun = { id: string; briefId: string; name: string }

/** How many cards the run behind a job asks for, the same count the room's strip makes. */
export function runNeedsCounter(
  orchestrations: readonly OrchestrationSummary[],
  workflows: readonly WorkflowRunSummary[],
): (job: Job) => number {
  return (job) => {
    if (job.recipe?.kind === 'orchestration') {
      const run = orchestrations.find((item) => item.id === job.recipe?.ref)
      return run ? orchestrationNeedEntries(run).length : 0
    }
    if (job.recipe?.kind === 'workflow') {
      const run = workflows.find((item) => item.id === job.recipe?.ref)
      return run ? workflowNeedEntries(run).length : 0
    }
    return 0
  }
}

/**
 * Runs that ask for an answer but that no listed chat's job (closed ones included) points to: each is one line on the
 * Needs you page and counts once. A run in both lists is the workflow run.
 */
export function orphanRuns(
  orchestrations: readonly OrchestrationSummary[],
  workflows: readonly WorkflowRunSummary[],
  jobsByRoom: Readonly<Record<string, readonly Job[]>>,
): OrphanRun[] {
  const linked = new Set(
    Object.values(jobsByRoom)
      .flat()
      .map((job) => job.recipe?.ref),
  )
  const runs = new Map<string, OrphanRun & { needs: number }>()
  for (const run of orchestrations)
    runs.set(run.id, {
      id: run.id,
      briefId: run.briefId,
      name: run.title,
      needs: orchestrationNeedEntries(run).length,
    })
  for (const run of workflows)
    runs.set(run.id, {
      id: run.id,
      briefId: run.briefId,
      name: run.workflowName,
      needs: workflowNeedEntries(run).length,
    })
  return [...runs.values()]
    .filter((run) => run.needs > 0 && !linked.has(run.id))
    .map(({ id, briefId, name }) => ({ id, briefId, name }))
}
