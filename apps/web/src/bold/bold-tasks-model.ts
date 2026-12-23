import type { AgentSummary, TaskColumn, TaskSummary } from '@score/contract'
import { durationText } from '../live/run-summary.ts'
import { canTalkTo } from './bold-agents.ts'
import { blockedTask, type TaskActionName } from './room/task-queries.ts'

// The Tasks board's pure parts (RT.U1-10): four places, and which move of a task leads to which. The server decides a
// task's column; the board only moves a blocked task into Needs you (a blocked badge is a decision of the person's even
// when the task is still listed as working) and shows a review in one of the four: another agent's inside Doing, and a
// finished task of Score's, which waits for the person's look, in Needs you (RT.R5-8).

export type BoardPlace = 'todo' | 'doing' | 'needs_you' | 'done'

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

export function boardColumn(task: TaskSummary): TaskColumn {
  return task.column !== 'done' && blockedTask(task) ? 'needs_you' : task.column
}

const PLACES: Record<TaskColumn, BoardPlace> = {
  planned: 'todo',
  working: 'doing',
  in_review: 'doing',
  needs_you: 'needs_you',
  done: 'done',
}
/** Its agent says it is finished and nobody but the person looks at it: Score's own tasks have no reviewer. */
export const isFinished = (task: TaskSummary): boolean =>
  task.by === 'score' && boardColumn(task) === 'in_review'

export const placeOf = (task: TaskSummary): BoardPlace =>
  isFinished(task) ? 'needs_you' : PLACES[boardColumn(task)]

export type TaskMove = {
  action: Exclude<TaskActionName, 'comment' | 'archive'>
  label: string
  /** Where it leads on the board; none for a move that stays in its place. */
  to?: BoardPlace
}
const START: TaskMove = { action: 'start', label: 'Start', to: 'doing' }
const BLOCK: TaskMove = { action: 'block', label: 'Block', to: 'needs_you' }
const COMPLETE: TaskMove = { action: 'complete', label: 'Mark done', to: 'done' }
const DONE: TaskMove = { action: 'complete', label: 'Done', to: 'done' }
const REVIEW: TaskMove = { action: 'request_review', label: 'Ask for review' }
const UNBLOCK: TaskMove = { action: 'unblock', label: 'Unblock', to: 'doing' }

/**
 * What a person may do with the task now. A task Score itself is working on takes no move until its run stops, and only
 * a blocked one can be unblocked: what waits on an approval is decided in its details.
 */
export function taskMoves(task: TaskSummary): TaskMove[] {
  switch (boardColumn(task)) {
    case 'planned':
      return [START, BLOCK]
    case 'working':
      return task.by === 'score' ? [] : [REVIEW, BLOCK, COMPLETE]
    case 'in_review':
      if (isFinished(task)) return [DONE]
      return [COMPLETE, BLOCK]
    case 'needs_you':
      return task.hermesStatus === 'blocked' ? [UNBLOCK] : []
    case 'done':
      return []
  }
}

export const moveTo = (task: TaskSummary, place: BoardPlace) =>
  taskMoves(task).find((move) => move.to === place)

/** Why a card can't be dropped there, for the person who let it go. Null: it can, or it stands there. */
export function dropRefusal(task: TaskSummary, place: BoardPlace): string | null {
  const here = placeOf(task)
  if (place === here || moveTo(task, place)) return null
  if (here === 'done') return 'It is done. Make a new task to go on with it.'
  if (here === 'needs_you' && !isFinished(task) && task.hermesStatus !== 'blocked')
    return 'It waits for your answer. Open it to decide.'
  if (here === 'doing' && taskMoves(task).length === 0)
    return 'It is being worked on. Stop the work in its chat first.'
  if (place === 'todo') return 'A task that was started doesn’t go back to To do.'
  if (isFinished(task)) return 'It is finished. Open it to ask for changes.'
  if (place === 'done') return 'Nobody has worked on it since. Start it first.'
  return 'It can’t go there from here.'
}

/** What is true of the task beyond its place, in the server's words; empty when the card says it all already. */
export function cardLine(task: TaskSummary): string {
  if (isFinished(task)) return 'Finished: look at it'
  const said = task.note?.trim() ?? ''
  return task.by === 'score' && ['planned', 'needs_you'].includes(boardColumn(task)) ? said : ''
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

export function groupTasks(tasks: TaskSummary[]): Record<BoardPlace, TaskSummary[]> {
  const places: Record<BoardPlace, TaskSummary[]> = { todo: [], doing: [], needs_you: [], done: [] }
  for (const task of [...tasks].sort(newestFirst)) places[placeOf(task)].push(task)
  return places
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
