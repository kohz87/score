import {
  cardLine,
  isFinished,
  NEED_BUTTONS,
  needButton,
  placeOf,
  TASK_NEED_WORDS,
  taskNeedsPerson,
  type AppTask,
  type TaskButton,
  type TaskDetail,
  type TaskNeedKind,
  type TaskSummary,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { readFirst } from '../../domain/score-tasks/read-first.ts'
import { projectedTasks } from '../../domain/tasks.ts'
import { waitOf, type WaitingRow } from '../../domain/what-waits.ts'
import { shownChat } from './shown-chats.ts'
import { mayPress } from './task-moves.ts'

// A task as the app shows it (decisions 230 and 232). Its place, its need and what can be done about it come from the contract, as
// on the board and in the bell; nothing of that is decided here.

const noteOf = (task: TaskSummary): string | null => {
  if (task.need) return TASK_NEED_WORDS[task.need.kind]
  // A task that was put aside keeps its time, and doesn't start at it.
  if (task.hermesStatus === 'scheduled') return 'Paused'
  if (task.column === 'done' && task.resultNew) return 'New result'
  if (task.badge) return task.badge.label
  if (isFinished(task)) return TASK_NEED_WORDS.check
  return task.column === 'in_review' ? 'In review' : null
}

/** Without those that would start what has to be read first; the Start of the first two is signed. */
function buttonsOf(sqlite: DatabaseSync, id: string, kind: TaskNeedKind): readonly TaskButton[] {
  const buttons = NEED_BUTTONS[kind]
  if (kind === 'start' || kind === 'late') return buttons
  const unread = readFirst(sqlite, id)
  return buttons.filter((action) => mayPress(unread, { action, asks: null }))
}

export const taskView = (sqlite: DatabaseSync, task: TaskSummary): AppTask => ({
  ...{ id: task.id, key: task.key, title: task.title, column: placeOf(task) },
  ...{ agentId: task.assignee, chatId: shownChat(sqlite, task.roomId), note: noteOf(task) },
  ...(task.start ? { start: task.start } : {}),
  changedAt: task.updatedAt,
  need: task.need
    ? {
        ...{ kind: task.need.kind, words: TASK_NEED_WORDS[task.need.kind], why: task.need.why },
        choices: task.need.choices,
        buttons: buttonsOf(sqlite, task.id, task.need.kind).map((action) => ({
          action,
          label: needButton(task.need!.kind, action),
        })),
      }
    : null,
  said: cardLine(task) || null,
  ...(task.gaveOut?.length ? { gaveOut: task.gaveOut } : {}),
  ...{ resultNew: task.resultNew ?? false },
  ...(task.gift ? { gift: task.gift } : {}),
})

/**
 * The tasks that stand in Needs you, newest change first. One that only an approval holds is that approval's card and no second one
 * (`asksBeside` of the page).
 */
export const tasksThatWait = (sqlite: DatabaseSync, now: number): TaskDetail[] =>
  projectedTasks(sqlite, now)
    .filter(
      (task) =>
        task.hermesStatus !== 'archived' &&
        taskNeedsPerson(task) &&
        (task.hermesStatus === 'blocked' || task.pendingApproval === null),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))

/** Which sentence of `what-waits.ts` says it, as in Telegram and in the brief. */
export const whatOf = ({ need, hermesStatus }: TaskSummary): WaitingRow['what'] =>
  need?.kind === 'start' ? 'start' : hermesStatus === 'review' ? 'review' : 'blocked'
/**
 * The same for the same wait. Its Start is asked for once, however often its text changes. Of a task that Hermes keeps nothing says
 * when it came to wait, so there each change counts.
 */
export const needIdOf = (sqlite: DatabaseSync, { id, need, by, updatedAt }: TaskSummary): string =>
  need?.kind === 'start'
    ? `start:${id}`
    : `needs:${id}:${by === 'score' ? (waitOf(sqlite, id) ?? 0) : updatedAt}`
