import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { NO_MEMORY, strangersReached } from '../../../domain/connector-sign-in/strangers.ts'
import { mainAgent } from '../../../domain/main-agent/main.ts'
import { taskOfRun } from '../../../domain/score-tasks/belongs.ts'
import { isAgentMade } from '../../../domain/score-tasks/rows.ts'
import { TURN_STOPPED } from './ask-person.ts'

// Which turn may write into its agent's memory, whichever engine it runs on.

const JobSourceRow = z.object({
  sourced: z.int().transform((value) => value === 1),
  kind: z.string().nullable(),
  startedBy: z.string().nullable(),
})

const OUTSIDE = 'Memory can’t be written in this chat.'
/** After a web page or, on Home, a mail the words may be theirs (R3-13h). The person decides. */
export const SUGGESTED =
  'This chat holds words from outside, from the web, mail or events, so it isn’t in your memory yet. The person sees it as a suggestion and decides.'

/** The main agent's own chat with the person. */
function isHome(sqlite: DatabaseSync, { agentId, jobId }: { agentId: string; jobId: string }) {
  const main = mainAgent(sqlite)
  return main?.agentId === agentId && main.jobId === jobId
}

/** Why no turn of this chat may write, whatever it reads: that never changes while the chat goes on. Null: it may. */
export function memoryClosed(
  sqlite: DatabaseSync,
  { runId, jobId }: { runId: string; jobId: string },
): string | null {
  const job = JobSourceRow.parse(
    sqlite
      .prepare(
        `SELECT source IS NOT NULL AS sourced, json_extract(source, '$.kind') AS kind,
           json_extract(source, '$.triggerId') AS startedBy FROM jobs WHERE id = ?`,
      )
      .get(jobId),
  )
  if (job.sourced && job.kind !== 'schedule' && job.kind !== 'task') return OUTSIDE
  // A task in a Direct chat has no job of its own. The job of an earlier try still names its task.
  const task = taskOfRun(sqlite, runId) ?? (job.kind === 'task' ? (job.startedBy ?? '') : null)
  return task !== null && isAgentMade(sqlite, task) ? OUTSIDE : null
}

/**
 * Null: this open turn may write. In a job that a trigger started, the text of strangers could write itself into every later
 * chat. A kind of source that isn't known here counts as one. So does a task that an agent made, or that builds on one: a
 * trigger's text may have made the agent do that. Words of strangers end it too, but on Home, which is one ongoing chat, the
 * main agent could then never learn again: there it becomes a suggestion, as after the web.
 */
export function memoryRefusal(
  sqlite: DatabaseSync,
  run: { agentId: string; runId: string },
  jobId: string | null,
): string | null {
  if (jobId === null) return TURN_STOPPED
  const { agentId, runId } = run
  if (!isHome(sqlite, { agentId, jobId }) && strangersReached(sqlite, { jobId })) return NO_MEMORY
  return memoryClosed(sqlite, { runId, jobId })
}
