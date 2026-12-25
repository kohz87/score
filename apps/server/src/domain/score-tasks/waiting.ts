import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { changeWaiting } from '../work/queue.ts'
import type { TaskOpening } from '@score/contract'
import { holdsOutside } from '../main-agent/may-start.ts'
import { openingPieces, openingText, toldTools, type Opening } from './opening.ts'
import { jobToGoOnIn } from './belongs.ts'
import { saidSince } from './said-since.ts'
import { needTask, parentsOf, type TaskRow } from './rows.ts'

// What a task says when it starts, and its call while that waits in a chat's "Next up".

const TITLE_CHARS = 200
export const titleOf = (task: TaskRow): string => task.title.slice(0, TITLE_CHARS)

const wordsOf = (sqlite: DatabaseSync, task: TaskRow, tools: boolean): Opening => ({
  ...{ key: `T-${task.n}`, title: task.title, body: task.body, tools },
  ...saidSince(sqlite, task.id, jobToGoOnIn(sqlite, task) !== null),
  // Its time came by itself, or a schedule made it.
  byItself: task.began === 'schedule',
  before: parentsOf(sqlite, task.id).map(({ id, n }) => {
    const { title, note, completed_at } = needTask(sqlite, id)
    return { key: `T-${n}`, title, note, done: completed_at !== null }
  }),
})
export const openingOf = (sqlite: DatabaseSync, task: TaskRow, tools: boolean): string =>
  openingText(wordsOf(sqlite, task, tools))

/**
 * For the person who is about to start it: exactly what `openingOf` says once they have, and which of it may hold words from
 * outside. A mark is on the whole task, so with one all that agents wrote there counts.
 */
export function openingToRead(sqlite: DatabaseSync, task: TaskRow, tools: boolean): TaskOpening {
  // Their press makes it theirs; only a time still to come starts it by itself.
  const began = task.start_at === null ? null : 'schedule'
  const marked = holdsOutside(sqlite, [task.id])
  const before = new Map(
    parentsOf(sqlite, task.id).map(({ id, n }) => [`T-${n}`, holdsOutside(sqlite, [id])]),
  )
  return openingPieces(wordsOf(sqlite, { ...task, began }, tools)).map(({ text, from }) => {
    if (typeof from === 'object') return { text, outside: before.get(from.before) === true }
    const agents = from === 'said' || (from === 'task' && task.origin !== 'person')
    return { text, outside: marked && agents }
  })
}

/** The chat in whose "Next up" the task's call waits. */
export function waitsIn(sqlite: DatabaseSync, id: string): string | null {
  const row = sqlite.prepare('SELECT room_id FROM room_queue WHERE trigger_id = ?').get(id)
  return row === undefined ? null : String(row['room_id'])
}

/**
 * The task was edited while its call waits: the call says what the task says now. `tools`: whether its agent has the two tools
 * of a task; by default as it was told before.
 */
export const refreshWaiting = (
  sqlite: DatabaseSync,
  id: string,
  now: string,
  tools?: boolean,
): DomainEventDraft[] =>
  changeWaiting(
    sqlite,
    id,
    (_, opening) => {
      const task = needTask(sqlite, id)
      const title = titleOf(task)
      return { title, opening: openingOf(sqlite, task, tools ?? toldTools(opening)) }
    },
    now,
  )

/** Given to another agent: the call goes, and the next wake asks again for the new one, with the tools that one has. */
export const forgetWaiting = (sqlite: DatabaseSync, id: string, now: string): DomainEventDraft[] =>
  changeWaiting(sqlite, id, () => null, now)
