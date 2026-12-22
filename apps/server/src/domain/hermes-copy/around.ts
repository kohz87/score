import type { DatabaseSync } from 'node:sqlite'
import { jobHave } from './copied-work.ts'
import { copiedTaskKeys } from './copy-notes.ts'
import { mapJob } from './map-job.ts'
import { mapTask, planLinks, taskKey } from './map-task.ts'
import type { CopyAround } from './preview.ts'
import type { HermesTask } from './types.ts'

/** What becomes of a job and a task, for the plan. The preview and the move both take it from here, so they agree. */
export function workAround(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
  shownZone?: string,
): Pick<CopyAround, 'mapJob' | 'mapTask'> {
  const have = jobHave(sqlite, now, shownZone)
  let links: { of: readonly HermesTask[]; byKey: Map<string, string[]> } | null = null
  const linksOf = (all: readonly HermesTask[]) => {
    if (links?.of !== all) {
      const planned = planLinks(all, agentId, copiedTaskKeys(sqlite))
      links = {
        of: all,
        byKey: new Map(planned.map(({ task, linked }) => [taskKey(task), linked])),
      }
    }
    return links.byKey
  }
  return {
    mapJob(job) {
      const { result, why, when } = mapJob(job, have)
      return { result, why, text: when === null ? null : `${when}\n\n${job.prompt}` }
    },
    mapTask(task, all) {
      const linked = new Set(linksOf(all).get(taskKey(task)))
      const mapped = mapTask(task, { now, agentId, linked })
      return { result: mapped.result, why: mapped.why, text: mapped.task?.body ?? null }
    },
  }
}
