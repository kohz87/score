import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { actsInProcess } from '../../engines/engine-of.ts'
import { outsideReached, type Reached } from '../connector-sign-in/strangers.ts'
import { NEWS_KINDS } from '../score-tasks/given-work.ts'
import { wasRemoved } from '../score-tasks/ending.ts'
import { readTaskRow } from '../score-tasks/rows.ts'
import { isThere } from './room-results.ts'

// A question of work that was given out (RT.U5-6): it goes to the agent that gave it when that one can answer from what it knows,
// else to the person, never to both.

const TRIES = 5
const PassedRow = z.object({ agentId: z.string(), roomId: z.string(), jobId: z.string() })
export const passedBy = (sqlite: DatabaseSync, taskId: string) =>
  PassedRow.optional().parse(
    sqlite
      .prepare(
        'SELECT agent_id AS agentId, room_id AS roomId, job_id AS jobId FROM passed_tasks WHERE task_id = ?',
      )
      .get(taskId),
  )

/** The task whose work this job is, when it is one; `open`: it still runs, so its agent can be told something. */
export function taskOfJob(
  sqlite: DatabaseSync,
  jobId: string,
): { id: string; open: boolean } | null {
  const row = sqlite
    .prepare(
      `SELECT t.id, t.status = 'running' AS open FROM score_tasks t JOIN jobs j ON j.id = t.job_id AND j.is_default = 0
       WHERE t.job_id = ? ORDER BY open DESC, t.n DESC LIMIT 1`,
    )
    .get(jobId)
  if (row === undefined) return null
  const { id, open } = z.object({ id: z.string(), open: z.int() }).parse(row)
  return { id, open: open === 1 }
}

/** Neither side has met words from outside: they could be what asks, or what answers. */
export function giverMayAnswer(sqlite: DatabaseSync, taskId: string): boolean {
  const giver = passedBy(sqlite, taskId)
  const task = readTaskRow(sqlite, taskId)
  // Only an agent that Score runs has the tool to answer with.
  if (!giver || !task || wasRemoved(sqlite, giver.agentId) || !actsInProcess(sqlite, giver.agentId))
    return false
  if (!isThere(sqlite, giver.roomId, giver.agentId)) return false
  // Two agents that ask and answer without end aren't getting anywhere.
  if (task.tries >= TRIES) return false
  const own = taskOfJob(sqlite, giver.jobId)
  if (own && !own.open) return false
  const marked = (who: Reached) => outsideReached(sqlite, who)
  return !marked({ jobId: giver.jobId }) && !(task.job_id && marked({ jobId: task.job_id }))
}

/**
 * The tasks whose question the giver was told and left, or can't answer any more: its own work was stopped, say, or has met words
 * from outside since.
 */
export const unanswered = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare(
      `SELECT t.id, p.task_id IS NULL OR (
         p.told >= (SELECT max(n) FROM score_task_activity WHERE task_id = t.id AND kind IN ${NEWS_KINDS})
         AND NOT EXISTS (SELECT 1 FROM message_runs m WHERE m.job_id = p.job_id AND m.agent_id = p.agent_id
           AND m.state IN ('pending', 'active'))) AS left_open
       FROM score_tasks t LEFT JOIN passed_tasks p ON p.task_id = t.id WHERE t.asks_giver = 1`,
    )
    .all()
    .map((row) => ({ id: String(row['id']), left: row['left_open'] === 1 }))
    .filter(({ id, left }) => left || !giverMayAnswer(sqlite, id))
    .map(({ id }) => id)
