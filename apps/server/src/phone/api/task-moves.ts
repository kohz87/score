import {
  boardColumn,
  isFinished,
  NEED_BUTTONS,
  needButton,
  TASK_BUTTONS,
  type AppMove,
  type AppTaskDetail,
  type TaskDetail,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isScoreTask } from '../../domain/ownership.ts'
import { TURNS_OF } from '../../domain/score-tasks/belongs.ts'
import { readFirst } from '../../domain/score-tasks/read-first.ts'
import { readTaskRow } from '../../domain/score-tasks/rows.ts'
import { isHermesRuntime } from '../../engines/engine-of.ts'

// What the person can do with a task from the phone, as on the web's board (`bold-tasks-model.ts`), and what its work took. The same
// list says what is drawn and what is let in (`task-acts.ts`).

export const ON_THE_WEB = {
  hermes: 'Hermes keeps this task. Change it in Score on the web.',
  unread:
    'Nobody has started this task yet, and not all that its agent gets is from you. Read it and start it in Score on the web.',
} as const

const move = (action: AppMove['action'], label: string, asks: AppMove['asks'] = null): AppMove => ({
  action,
  label,
  asks,
})
const DONE = move('complete', 'Mark done')
const CHANGE = move('request_changes', TASK_BUTTONS.request_changes, 'words')
const ARCHIVE = move('archive', 'Archive', 'sure')
const ASKS: Partial<Record<AppMove['action'], AppMove['asks']>> = {
  ...{ start: 'finger', answer: 'words', request_changes: 'words', give: 'agent' },
}

/** These start it. Of a task that has to be read first only the signed Start is offered (`score-tasks/read-first.ts`). */
const STARTS: ReadonlySet<string> = new Set(['start', 'start_now', 'unblock', 'give', 'answer', 'request_changes', 'restart']) // prettier-ignore
export const mayPress = (unread: boolean, { action, asks }: Pick<AppMove, 'action' | 'asks'>) =>
  !unread || asks === 'finger' || !STARTS.has(action)

function movesNow(task: TaskDetail): AppMove[] {
  const { need, hermesStatus: status } = task
  if (need)
    return NEED_BUTTONS[need.kind].map((action) =>
      move(
        action,
        needButton(need.kind, action),
        need.kind === 'late' && action === 'unblock' ? 'finger' : (ASKS[action] ?? null),
      ),
    )
  switch (boardColumn(task)) {
    case 'planned': {
      const waits = Boolean(task.start && (task.start.at !== null || task.start.after.length))
      const start = waits ? move('start_now', 'Start now') : move('start', 'Start')
      // One that goes by itself in a moment has nothing to press.
      const goes = !waits && task.start?.wanted === true
      return [...(goes ? [] : [start]), DONE]
    }
    case 'working':
      // Its question is with the agent that gave it: nothing runs that has to be stopped.
      return status === 'blocked' ? [move('leave', TASK_BUTTONS.leave), DONE] : [move('stop', 'Stop', 'sure')] // prettier-ignore
    case 'needs_you':
      return status === 'blocked' ? [move('unblock', 'Unblock'), move('reopen', 'Put back in To do'), DONE] : [] // prettier-ignore
    case 'done':
      return [
        ...(task.assignee === null ? [] : [CHANGE]),
        move('reopen', 'Reopen'),
        ...(task.assignee === null ? [] : [move('restart', 'Reopen and start')]),
      ]
    case 'in_review':
      return isFinished(task) ? [move('complete', TASK_BUTTONS.complete), CHANGE] : []
  }
}

/** All that is possible now. */
export function possible(
  sqlite: DatabaseSync,
  task: TaskDetail,
): Required<Pick<AppTaskDetail, 'moves' | 'edits' | 'onlyInScore'>> {
  if (!isScoreTask(task.id)) return { moves: [], edits: [], onlyInScore: ON_THE_WEB.hermes }
  const unread = readFirst(sqlite, task.id)
  const asksStart = task.need?.kind === 'start' || task.need?.kind === 'late'
  const status = task.hermesStatus
  const waits = ['todo', 'ready', 'scheduled', 'blocked'].includes(status)
  const free = !asksStart && !unread
  const moves = movesNow(task).filter(
    (one) =>
      mayPress(unread, one) &&
      // Nobody does it yet: choose who first.
      (task.assignee !== null || !['start', 'start_now', 'unblock'].includes(one.action)),
  )
  return {
    moves: status === 'running' ? moves : [...moves, ARCHIVE],
    edits: [
      ...(waits ? (['who'] as const) : []),
      ...(waits && free ? (['when'] as const) : []),
      ...(status === 'done' ? [] : (['check'] as const)),
    ],
    onlyInScore: unread && !asksStart ? ON_THE_WEB.unread : null,
  }
}

const RunsSchema = z.array(
  z.object({
    runtime: z.string(),
    usd: z.number().nonnegative().nullable(),
    kind: z.string().nullable(),
  }),
)
/** What the last try cost, over all of its turns. */
export function costOf(sqlite: DatabaseSync, id: string): AppTaskDetail['cost'] {
  const row = readTaskRow(sqlite, id)
  if (!row?.job_id || !row.message_id) return null
  const runs = RunsSchema.parse(
    sqlite
      .prepare(
        `SELECT r.runtime, r.cost_usd AS usd, r.cost_kind AS kind FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE ${TURNS_OF}`,
      )
      .all(row.job_id, row.message_id),
  )
  if (!runs.length) return null
  // Hermes keeps its costs per session, so what stands on one of its runs is only a part.
  const known = runs.filter(
    ({ runtime, usd, kind }) => usd !== null && kind !== 'unknown' && !isHermesRuntime(runtime),
  )
  return {
    usd: known.length ? known.reduce((sum, { usd }) => sum + usd!, 0) : null,
    estimated: known.some(({ kind }) => kind === 'estimated'),
    atLeast: known.length > 0 && known.length < runs.length,
  }
}
