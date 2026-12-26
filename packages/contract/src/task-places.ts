import type { OpeningPart } from './task-needs.ts'
import type { TaskColumn, TaskSummary } from './types.ts'

// Where a task stands on the board and what its card says beyond that (RT.U1-10, RT.U5-6). One place, so that the web's board and
// the app's can't differ (decisions 230 and 232).

export type BoardPlace = 'todo' | 'doing' | 'needs_you' | 'done'

type Stands = Pick<TaskSummary, 'column' | 'badge' | 'by'>

export const blockedTask = ({ column, badge }: Pick<Stands, 'column' | 'badge'>): boolean =>
  column === 'needs_you' || badge?.kind === 'blocked'

/** Its agent is done and only the person looks at it: Score's own tasks have no reviewer. */
export const isFinished = (task: Stands): boolean =>
  task.by === 'score' && task.column === 'in_review' && task.badge?.kind !== 'blocked'

export const boardColumn = (task: Stands): TaskColumn =>
  task.column !== 'done' && blockedTask(task) ? 'needs_you' : task.column

const PLACES: Readonly<Record<TaskColumn, BoardPlace>> = {
  planned: 'todo',
  working: 'doing',
  in_review: 'doing',
  needs_you: 'needs_you',
  done: 'done',
}
export const placeOf = (task: Stands): BoardPlace =>
  isFinished(task) ? 'needs_you' : PLACES[boardColumn(task)]

/** What is true of the task beyond its place, in the server's words; empty when the card says it all already. */
export function cardLine(task: Stands & Pick<TaskSummary, 'note' | 'need'>): string {
  const said = task.note?.trim() ?? ''
  // Why it waits is Score's own sentence; what its agent asks or found out is the agent's.
  if (task.need) return task.need.kind === 'start' ? task.need.why : said || task.need.why
  if (isFinished(task)) return 'Finished: look at it'
  return task.by === 'score' && ['planned', 'needs_you'].includes(boardColumn(task)) ? said : ''
}

/** Of a done task whose agent left no word. */
export const NOTHING_WRITTEN = 'It is done. Nothing was written about it.'

/** Whose words a part of an opening is; null: the task's own. `nameOf`: what an agent is called. */
export function fromWhom(
  { kind, by, task }: Pick<OpeningPart, 'kind' | 'by' | 'task'>,
  nameOf: (agentId: string) => string,
): string | null {
  const name = by ? nameOf(by) : null
  switch (kind) {
    case 'note':
      return [`From ${task!.key}`, name, task!.title].filter(Boolean).join(' · ')
    case 'comment':
      return by === 'you' ? 'You wrote' : `${name} wrote`
    case 'answer':
      return by === 'you' ? 'Your answer' : `Answer of ${name}`
    case 'earlier':
      return 'From an earlier try'
    case 'question':
      return 'Its question'
    case 'change':
      return 'What you want changed'
    default:
      return null
  }
}
