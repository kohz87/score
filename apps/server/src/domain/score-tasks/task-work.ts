import type { DatabaseSync } from 'node:sqlite'
import { agentPausedAt } from '../agent-lifecycle.ts'
import { teamPausedAt } from '../team-pause.ts'
import type { WorkKind } from '../work/kinds.ts'
import { readTaskRow } from './rows.ts'
import { moveTask, unwantTask } from './store.ts'

/** The number of the try is the call's id: a wake, however often it comes, asks for the same call until one has started. */
export const callOf = (task: { tries: number }): string => String(task.tries + 1)

const isWorking = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare("SELECT 1 FROM score_tasks WHERE status = 'running' AND assignee = ? LIMIT 1")
    .get(agentId) !== undefined

export const isPaused = (sqlite: DatabaseSync, agentId: string): boolean =>
  teamPausedAt(sqlite) !== null || agentPausedAt(sqlite, agentId) !== null

/** A task as work (RT.R5-5): its assignee's, without a cap. Dropped by Score it stays ready, and a later wake asks again. */
export const taskWork: WorkKind = {
  wanted(sqlite, { startedBy, callId }) {
    const task = readTaskRow(sqlite, startedBy)
    if (task?.status !== 'ready' || task.assignee === null || callOf(task) !== callId)
      return { dropped: 'This task isn’t ready any more.' }
    if (isPaused(sqlite, task.assignee)) return { dropped: 'Paused from Score.' }
    if (isWorking(sqlite, task.assignee)) return { dropped: 'This agent works on another task.' }
    return { agentId: task.assignee, spendCapUsd: null }
  },
  started: (sqlite, { startedBy }, work, now) =>
    moveTask(sqlite, startedBy, 'begin', now, { work }).drafts,
  dropped: (sqlite, { startedBy }, why, now) =>
    why.by === 'person' && readTaskRow(sqlite, startedBy)
      ? unwantTask(sqlite, startedBy, now).drafts
      : [],
}
