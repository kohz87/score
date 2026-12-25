import type { DatabaseSync } from 'node:sqlite'
import type { WorkKind } from '../work/kinds.ts'
import { asksAfterOutside } from '../main-agent/may-start.ts'
import { workPaused } from '../work/paused.ts'
import { jobToGoOnIn } from './belongs.ts'
import { readTaskRow } from './rows.ts'
import { moveTask, unwantTask } from './store.ts'

/** The number of the try is the call's id: a wake, however often it comes, asks for the same call until one has started. */
export const callOf = (task: { tries: number }): string => String(task.tries + 1)

export const isWorking = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare(
      "SELECT 1 FROM score_tasks WHERE status = 'running' AND waits = 0 AND assignee = ? LIMIT 1",
    )
    .get(agentId) !== undefined

const inPausedBrief = (sqlite: DatabaseSync, taskId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM brief_tasks b JOIN briefs r ON r.id = b.brief_id
       WHERE b.task_id = ? AND r.paused_at IS NOT NULL LIMIT 1`,
    )
    .get(taskId) !== undefined

/**
 * Whether the team, the agent or a brief of the task is paused. A pause parks its tasks, but only after the commit that made one
 * ready (`http/task-holds.ts`), so nothing goes by the state alone.
 */
export const isPaused = (sqlite: DatabaseSync, taskId: string, agentId: string): boolean =>
  workPaused(sqlite, agentId) || inPausedBrief(sqlite, taskId)

/** A task as work (RT.R5-5): its assignee's, without a cap. Dropped by Score it stays ready, and a later wake asks again. */
export const taskWork: WorkKind = {
  wanted(sqlite, { startedBy, callId }) {
    const task = readTaskRow(sqlite, startedBy)
    if (task?.status !== 'ready' || task.assignee === null || callOf(task) !== callId)
      return { dropped: 'This task isn’t ready any more.' }
    if (isPaused(sqlite, startedBy, task.assignee)) return { dropped: 'Paused from Score.' }
    if (isWorking(sqlite, task.assignee)) return { dropped: 'This agent works on another task.' }
    if (asksAfterOutside(sqlite, task)) return { dropped: 'It waits for your Start.' }
    return { agentId: task.assignee, spendCapUsd: null, goesOnIn: jobToGoOnIn(sqlite, task) }
  },
  started: (sqlite, { startedBy }, work, now) =>
    moveTask(sqlite, startedBy, 'begin', now, { work }).drafts,
  dropped: (sqlite, { startedBy }, why, now) =>
    why.by === 'person' && readTaskRow(sqlite, startedBy)
      ? unwantTask(sqlite, startedBy, now).drafts
      : [],
}
