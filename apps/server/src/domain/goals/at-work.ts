import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'

// A goal that was started keeps the message with its card, and its chat: without them nobody could stop it.

const STARTED = "state IN ('waiting', 'running', 'paused')"
export const GOAL_AT_WORK = 'A goal is at work here. End the goal first.'

export const isGoalMessageAtWork = (sqlite: DatabaseSync, messageId: string): boolean =>
  sqlite.prepare(`SELECT 1 FROM goals WHERE message_id = ? AND ${STARTED}`).get(messageId) !==
  undefined

export const goalAtWork = (sqlite: DatabaseSync, jobId: string): boolean =>
  sqlite.prepare(`SELECT 1 FROM goals WHERE job_id = ? AND ${STARTED}`).get(jobId) !== undefined

export function assertNoGoalAtWork(sqlite: DatabaseSync, jobId: string): void {
  if (goalAtWork(sqlite, jobId)) throw new HttpError(409, 'conflict', GOAL_AT_WORK)
}
