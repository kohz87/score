import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import type { TaskColumn } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { taskStatus } from '../brief-queries.ts'
import { assertRead } from './read-first.ts'
import type { TaskMove } from './states.ts'
import { getTask, readTaskRow } from './rows.ts'
import { startNow } from './start.ts'
import { commentTask, markTask, moveTask } from './store.ts'

/** The actions of `POST /api/tasks/:taskId/actions`, as Score's own tasks take them. */
export type TaskActionName =
  | 'start'
  | 'block'
  | 'schedule'
  | 'unblock'
  | 'request_review'
  | 'request_changes'
  | 'reopen'
  | 'restart'
  | 'complete'
  | 'archive'
  | 'start_now'
  | 'comment'
  | 'answer'
  | 'leave'
  | 'opened'

const MOVES: Record<Exclude<TaskActionName, 'comment' | 'opened' | 'start_now'>, TaskMove> = {
  start: 'start',
  block: 'block',
  schedule: 'park',
  unblock: 'unblock',
  request_review: 'request_review',
  request_changes: 'request_changes',
  reopen: 'reopen',
  restart: 'restart',
  complete: 'complete',
  archive: 'archive',
  answer: 'answer',
  leave: 'leave',
}

export interface TaskActionAnswer {
  taskId: string
  action: TaskActionName
  hermesStatus: string
}

/**
 * The person saw the task in this column when they moved it. It may have moved on since, by another window or by itself: then
 * nothing happens to it, because what they asked for was meant for the task as it stood there.
 */
export function assertStillIn(
  sqlite: DatabaseSync,
  taskId: string,
  from: TaskColumn | undefined,
  now: string,
): void {
  const task = from === undefined ? undefined : getTask(sqlite, taskId, now)
  if (task && task.column !== from)
    throw new HttpError(
      409,
      'conflict',
      'This task changed in the meantime. Look where it stands now.',
      { hermesStatus: task.hermesStatus },
    )
}

/**
 * The person starts what they read (RT.U5-1). Somebody may have changed it since; one that was started meanwhile, by another
 * window, is started already and needs no second look.
 */
function assertAsRead(
  sqlite: DatabaseSync,
  { taskId, action, seen }: { taskId: string; action: TaskActionName; seen?: string | undefined },
): void {
  const row = seen === undefined ? undefined : readTaskRow(sqlite, taskId)
  if (!row || row.updated_at === seen || (action === 'start' && row.wanted)) return
  throw new HttpError(409, 'conflict', 'This task was changed since you read it. Read it again.', {
    hermesStatus: row.status,
  })
}

export function taskAction(
  sqlite: DatabaseSync,
  req: {
    taskId: string
    action: TaskActionName
    text?: string | undefined
    author?: string | undefined
    from?: TaskColumn | undefined
    seen?: string | undefined
  },
  now: string,
): { answer: TaskActionAnswer; drafts: DomainEventDraft[] } {
  const { taskId, action, text, author = 'you' } = req
  assertStillIn(sqlite, taskId, req.from, now)
  assertAsRead(sqlite, req)
  const answer = ({ task, drafts }: ReturnType<typeof moveTask>) => ({
    // The state of the row, not the column: a task with an open card is in Needs you and still running.
    answer: { taskId, action, hermesStatus: taskStatus(task) },
    drafts,
  })
  const row = readTaskRow(sqlite, taskId)
  // Pauses release with `unblock` (`http/task-holds.ts`): for a parked task that is the way back from the pause, which
  // must not start what nobody started.
  const parked = action === 'unblock' && row?.status === 'scheduled'
  const move = action === 'comment' || action === 'opened' ? null : action === 'start_now' ? 'start' : MOVES[action] // prettier-ignore
  // One that goes by itself already: Start changes nothing about it, unless its time has just come.
  const goes = action === 'start' && row?.wanted && (row.start_at === null || row.start_at > now)
  if (move && author === 'you' && !parked && !goes) assertRead(sqlite, taskId, { move, seen: req.seen }) // prettier-ignore
  if (action === 'comment') return answer(commentTask(sqlite, taskId, text ?? '', author, now))
  if (action === 'start_now') return answer(startNow(sqlite, taskId, now))
  if (action === 'opened') return answer(markTask(sqlite, taskId, { opened: true }, now))
  if (action === 'answer' && !text?.trim())
    throw new HttpError(400, 'bad_request', 'Write an answer first.')
  return answer(moveTask(sqlite, taskId, parked ? 'unpark' : MOVES[action], now, { text, author }))
}
