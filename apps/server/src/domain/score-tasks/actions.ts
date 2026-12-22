import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { taskStatus } from '../brief-queries.ts'
import type { TaskMove } from './states.ts'
import { readTaskRow } from './rows.ts'
import { commentTask, moveTask } from './store.ts'

/** The actions of `POST /api/tasks/:taskId/actions`, as Score's own tasks take them. */
export type TaskActionName =
  | 'start'
  | 'block'
  | 'schedule'
  | 'unblock'
  | 'request_review'
  | 'request_changes'
  | 'complete'
  | 'archive'
  | 'comment'

const MOVES: Record<Exclude<TaskActionName, 'comment'>, TaskMove> = {
  start: 'start',
  block: 'block',
  schedule: 'park',
  unblock: 'unblock',
  request_review: 'request_review',
  request_changes: 'request_changes',
  complete: 'complete',
  archive: 'archive',
}

export interface TaskActionAnswer {
  taskId: string
  action: TaskActionName
  hermesStatus: string
}

export function taskAction(
  sqlite: DatabaseSync,
  req: {
    taskId: string
    action: TaskActionName
    text?: string | undefined
    author?: string | undefined
  },
  now: string,
): { answer: TaskActionAnswer; drafts: DomainEventDraft[] } {
  const { taskId, action, text, author = 'you' } = req
  const answer = ({ task, drafts }: ReturnType<typeof moveTask>) => ({
    // The state of the row, not the column: a task with an open card is in Needs you and still running.
    answer: { taskId, action, hermesStatus: taskStatus(task) },
    drafts,
  })
  if (action === 'comment') return answer(commentTask(sqlite, taskId, text ?? '', author, now))
  // Pauses release with `unblock` (`http/task-holds.ts`): for a parked task that is the way back from the pause, which
  // must not start what nobody started.
  const parked = action === 'unblock' && readTaskRow(sqlite, taskId)?.status === 'scheduled'
  return answer(moveTask(sqlite, taskId, parked ? 'unpark' : MOVES[action], now, { text, author }))
}
