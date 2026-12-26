import {
  boardColumn,
  isFinished,
  NEED_BUTTONS,
  needButton,
  placeOf,
  TASK_BUTTONS,
  type AgentSummary,
  type BoardPlace,
  type TaskButton,
  type TaskSummary,
} from '@score/contract'
import { durationText } from '../live/run-summary.ts'
import { canTalkTo } from './bold-agents.ts'
import type { TaskActionName } from './room/task-queries.ts'
import { nextDueFirst, waitsForAnything } from './task-start/start-words.ts'

// The Tasks board's pure parts (RT.U1-10): four places, and which move of a task leads to which. The server decides a
// task's column; the board only moves a blocked task into Needs you (a blocked badge is a decision of the person's even
// when the task is still listed as working) and shows a review in one of the four: another agent's inside Doing, and a
// result of Score's that the person wanted to look at in Needs you (RT.R5-8, RT.U5-6). Where a task stands is the contract's
// (`task-places.ts`), the same for the app.

export { boardColumn, cardLine, isFinished, placeOf, type BoardPlace } from '@score/contract'

export const BOARD_PLACES: { id: BoardPlace; title: string }[] = [
  { id: 'todo', title: 'To do' },
  { id: 'doing', title: 'Doing' },
  { id: 'needs_you', title: 'Needs you' },
  { id: 'done', title: 'Done' },
]
export const placeTitle = (place: BoardPlace) =>
  BOARD_PLACES.find((item) => item.id === place)!.title

/** Done lists this many newest tasks until "Show more". */
export const DONE_LIMIT = 8

export type TaskMove = {
  action: Exclude<TaskActionName, 'comment' | 'archive' | 'opened'>
  label: string
  /** Where it leads on the board; none for a move that stays in its place. */
  to?: BoardPlace
  /** What comes first: whether to stop the work, the words for its agent, or the whole text of what would start. */
  asks?: 'stop' | 'words' | 'text'
}
const START: TaskMove = { action: 'start', label: 'Start', to: 'doing' }
/** Without the time or the tasks it waits for (decision 229). */
const START_NOW: TaskMove = { action: 'start_now', label: 'Start now', to: 'doing' }
/** What asks for a Start is started in its details, below all that its agent gets. */
const READ_FIRST: TaskMove = { ...START, asks: 'text' }
const BLOCK: TaskMove = { action: 'block', label: 'Block', to: 'needs_you' }
const COMPLETE: TaskMove = { action: 'complete', label: 'Mark done', to: 'done' }
const DONE: TaskMove = { action: 'complete', label: TASK_BUTTONS.complete, to: 'done' }
const REVIEW: TaskMove = { action: 'request_review', label: 'Ask for review' }
const UNBLOCK: TaskMove = { action: 'unblock', label: 'Unblock', to: 'doing' }
const PUT_BACK: TaskMove = { action: 'reopen', label: 'Put back in To do', to: 'todo' }
const REOPEN: TaskMove = { action: 'reopen', label: 'Reopen', to: 'todo' }
const LEAVE: TaskMove = { action: 'leave', label: TASK_BUTTONS.leave, to: 'todo' }
const ANSWER: TaskMove = { action: 'answer', label: 'Answer', to: 'doing', asks: 'words' }
const RESTART: TaskMove = { action: 'restart', label: 'Reopen and start', to: 'doing' }
const CHANGES: TaskMove = {
  action: 'request_changes',
  label: TASK_BUTTONS.request_changes,
  to: 'doing',
  asks: 'words',
}
const STOPS: TaskMove[] = [
  { action: 'stop', label: 'Stop', to: 'todo', asks: 'stop' },
  { action: 'complete', label: 'Stop and mark done', to: 'done', asks: 'stop' },
]

/**
 * What a person may do with the task now: the one list for a card's menu, for dragging it and for the buttons in its details
 * (RT.U1-40). Hermes' tasks keep what Hermes' board takes. What waits on an approval is decided in its details.
 */
export function taskMoves(task: TaskSummary): TaskMove[] {
  return task.readFirst ? movesOf(task).flatMap(belowItsText) : movesOf(task)
}
/** Nobody has read this one, and it never began: it starts below its whole text, and by no other move (`score-tasks/read-first.ts`). */
const NEVER_UNREAD: ReadonlySet<TaskMove['action']> = new Set(['restart', 'request_changes', 'answer']) // prettier-ignore
const STARTS: ReadonlySet<TaskMove['action']> = new Set(['start', 'start_now', 'unblock'])
const belowItsText = (move: TaskMove): TaskMove[] =>
  NEVER_UNREAD.has(move.action) ? [] : [STARTS.has(move.action) ? { ...move, asks: 'text' } : move]
const unreadWords = (task: TaskSummary, button: TaskButton) =>
  task.readFirst === true && NEVER_UNREAD.has(button as TaskMove['action'])
/** What its need offers, for this task. */
export const needButtons = (task: TaskSummary): readonly TaskButton[] =>
  task.need ? NEED_BUTTONS[task.need.kind].filter((button) => !unreadWords(task, button)) : []

function movesOf(task: TaskSummary): TaskMove[] {
  const own = task.by === 'score'
  if (own && task.need && boardColumn(task) === 'needs_you') return needMoves(task)
  switch (boardColumn(task)) {
    case 'planned':
      return own ? [waitsForAnything(task) ? START_NOW : START, BLOCK, COMPLETE] : [START, BLOCK]
    case 'working':
      // Its question is with the agent that gave it: nothing runs that has to be stopped.
      if (own && task.hermesStatus === 'blocked') return [LEAVE, COMPLETE]
      return own ? STOPS : [REVIEW, BLOCK, COMPLETE]
    case 'in_review':
      return own ? [DONE, CHANGES, PUT_BACK] : [COMPLETE, BLOCK]
    case 'needs_you':
      if (task.hermesStatus !== 'blocked') return []
      // No text stands beside it here: back in To do it has its Start.
      if (task.readFirst) return [PUT_BACK, COMPLETE]
      return own ? [UNBLOCK, PUT_BACK, COMPLETE] : [UNBLOCK]
    case 'done':
      return own ? [REOPEN, RESTART] : []
  }
}

/** What a task that asks for something offers: the way on its need names first, then leaving it, then ending it. */
function needMoves(task: TaskSummary): TaskMove[] {
  const kind = task.need!.kind
  if (kind === 'start') return [READ_FIRST, LEAVE, COMPLETE]
  const again: TaskMove = {
    ...{ ...UNBLOCK, label: needButton(kind, 'unblock') },
    ...(kind === 'late' ? { asks: 'text' as const } : {}),
  }
  return [kind === 'question' ? ANSWER : again, LEAVE, COMPLETE]
}

/** The moves that have their button in the "Needs you" block of the details; the others stand under "Move it". */
export const inNeedsBlock = (task: TaskSummary, move: TaskMove): boolean =>
  // Its button stands under "When it starts".
  move.action === 'start_now' ||
  // Below its text.
  move.asks === 'text' ||
  (task.need
    ? NEED_BUTTONS[task.need.kind].includes(move.action as TaskButton)
    : move.action === 'unblock' ||
      (isFinished(task) && ['complete', 'request_changes'].includes(move.action)))

/** The buttons of a card in Needs you: the two that its need names first. One that needs words opens the details. */
export const cardButtons = (task: TaskSummary): readonly TaskButton[] =>
  task.need && placeOf(task) === 'needs_you'
    ? needButtons(task)
        .filter((button) => button !== 'give')
        .slice(0, 2)
    : []
export const buttonMove = (task: TaskSummary, button: TaskButton): TaskMove | undefined =>
  button === 'request_changes'
    ? CHANGES
    : button === 'complete'
      ? DONE
      : taskMoves(task).find((move) => move.action === button)

export const moveTo = (task: TaskSummary, place: BoardPlace) =>
  taskMoves(task).find((move) => move.to === place)

/** What a column says while a card is held that it takes. */
export function dropHint(move: TaskMove): string {
  if (move.asks === 'stop') return 'Stops the work first'
  if (move.action === 'answer') return 'Answer its question'
  if (move.asks === 'text') return 'Read it, then start'
  return move.asks === 'words' ? 'Say what to change' : move.label
}

/** Why a card can't be dropped there, for the column and for the person who let it go. Null: it can, or it stands there. */
export function dropRefusal(task: TaskSummary, place: BoardPlace): string | null {
  const here = placeOf(task)
  if (place === here || moveTo(task, place)) return null
  if (here === 'done')
    return task.by === 'score'
      ? 'It is done. Reopen it first: move it to To do or Doing.'
      : 'It is done. Make a new task to go on with it.'
  if (place === 'needs_you' && task.by === 'score')
    return 'It goes there by itself when it needs you.'
  if (here === 'needs_you' && task.hermesStatus !== 'blocked')
    return 'It waits for your answer. Open it to decide.'
  if (place === 'todo') return 'A task that was started doesn’t go back to To do.'
  if (place === 'done') return 'Nobody has worked on it since. Start it first.'
  return 'It can’t go there from here.'
}

/** The chat a task belongs to: its room, else the direct chat with the agent that does it. */
export function taskChat(task: TaskSummary, agents: AgentSummary[]): string | null {
  if (task.roomId) return `/b?room=${encodeURIComponent(task.roomId)}`
  const agent = agents.find((item) => item.id === task.assignee)
  return agent && canTalkTo(agent) ? `/b?with=${encodeURIComponent(agent.id)}` : null
}

export type TaskFilter = { agent: string | null; room: string | null }

const newestFirst = (a: TaskSummary, b: TaskSummary) =>
  b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)

export function filterTasks(tasks: TaskSummary[], filter: TaskFilter): TaskSummary[] {
  return tasks.filter(
    (task) =>
      (filter.agent === null || task.assignee === filter.agent) &&
      (filter.room === null || task.roomId === filter.room),
  )
}

/** `place`: where each stands on the board now; a card that was just dropped stands where it was let go. */
export function groupTasks(
  tasks: TaskSummary[],
  place: (task: TaskSummary) => BoardPlace = placeOf,
): Record<BoardPlace, TaskSummary[]> {
  const places: Record<BoardPlace, TaskSummary[]> = { todo: [], doing: [], needs_you: [], done: [] }
  for (const task of [...tasks].sort(newestFirst)) places[place(task)].push(task)
  return { ...places, todo: nextDueFirst(places.todo) }
}

/** The room filter appears only when the tasks span two or more rooms; a task with no room is not a room. */
export function roomChoices(tasks: TaskSummary[]): string[] {
  const rooms = new Set<string>()
  for (const task of tasks) if (task.roomId) rooms.add(task.roomId)
  return rooms.size >= 2 ? [...rooms] : []
}

export function elapsedLabel(task: TaskSummary): string {
  if (task.elapsedSec !== null && task.elapsedSec > 0) return durationText(task.elapsedSec)
  return task.column === 'planned' ? 'queued' : ''
}

export function progressPercent(task: TaskSummary): number | null {
  return task.progress === null ? null : Math.round(Math.min(1, Math.max(0, task.progress)) * 100)
}
