import type { Job, OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import { orchestrationNeedEntries, workflowNeedEntries } from '../room/run-safety-entries.ts'

export type AskingRun = {
  id: string
  kind: 'orchestration' | 'workflow'
  briefId: string
  name: string
  /** When the run last changed: when it began to ask, as near as its summary says. */
  at: string
  /** One per card the run asks for, in the keys the room's run cards register (RunPin). */
  keys: string[]
}

/** Every run that asks for an answer, once. A run in both lists is the workflow run. */
export function askingRuns(
  orchestrations: readonly OrchestrationSummary[],
  workflows: readonly WorkflowRunSummary[],
): AskingRun[] {
  const runs = new Map<string, AskingRun>()
  for (const run of orchestrations)
    runs.set(run.id, {
      id: run.id,
      kind: 'orchestration',
      briefId: run.briefId,
      name: run.title,
      at: run.updatedAt,
      keys: orchestrationNeedEntries(run).map((entry) => `run:${run.id}:${entry.key}`),
    })
  for (const run of workflows)
    runs.set(run.id, {
      id: run.id,
      kind: 'workflow',
      briefId: run.briefId,
      name: run.workflowName,
      at: run.updatedAt,
      keys: workflowNeedEntries(run).map((entry) => `workflow:${run.id}:${entry.key}`),
    })
  return [...runs.values()].filter((run) => run.keys.length > 0)
}

/**
 * What the room's run cards read from a job: its id and the run it links to. Stopping a job closes it at once while its
 * run may still ask, and a run may be on no chat at all, so the page hands the cards one of these per run.
 */
export function runJob(run: AskingRun, jobId: string): Job {
  return { id: jobId, recipe: { kind: run.kind, ref: run.id }, updatedAt: run.at } as Job
}
