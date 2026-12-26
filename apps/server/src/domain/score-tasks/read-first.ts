import type { DatabaseSync } from 'node:sqlite'
import type { TaskWhen } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { STARTS, type TaskMove } from './states.ts'

// Work that the person has to read before it starts (decision 230): its agent has never begun, and an agent made it or words from
// outside are in what it would get. It may have asked for a Start once and been left, so what it asks for now says nothing: whatever
// way it goes, through Done and back too, the first try begins only below the whole text. THE place for it, under the web and the app.

/** As SQL, for a row `t` of `score_tasks`. A mark is on a whole task, so one on it or on a task before it is enough. */
export const READ_FIRST = `(t.tries = 0 AND (t.origin = 'agent' OR t.created_by NOT IN ('you', 'score') OR t.asks_start IS NOT NULL
  OR EXISTS (SELECT 1 FROM outside_words w WHERE w.kind = 'task'
    AND (w.id = t.id OR w.id IN (SELECT depends_on FROM score_task_links WHERE task_id = t.id)))))`

export const readFirst = (sqlite: DatabaseSync, id: string): boolean =>
  sqlite.prepare(`SELECT 1 FROM score_tasks t WHERE t.id = ? AND ${READ_FIRST}`).get(id) !==
  undefined

const READ = 'Nobody has started this task yet. Read all that its agent gets, then press Start.'
const NEVER_BEGAN =
  'Nobody has started this task yet. Put it back in To do, read all that its agent gets, then press Start.'
/** The text of a task stands above these; the others start one whose text the person can't have read there. */
const BELOW_THE_TEXT: ReadonlySet<TaskMove> = new Set(['start', 'unblock'])

/** The person presses something that starts it. `seen`: the version whose text they read. */
export function assertRead(
  sqlite: DatabaseSync,
  id: string,
  { move, seen }: { move: TaskMove; seen: string | undefined },
): void {
  if (!STARTS.has(move) || !readFirst(sqlite, id)) return
  if (!BELOW_THE_TEXT.has(move)) throw new HttpError(409, 'conflict', NEVER_BEGAN)
  if (seen === undefined) throw new HttpError(409, 'conflict', READ)
}
/** The same for another choice of when it starts: at a time it would begin with nobody there. */
export function assertReadFor(
  sqlite: DatabaseSync,
  id: string,
  { when, seen }: { when?: TaskWhen | undefined; seen?: string | undefined },
): void {
  if (when !== undefined && when.kind !== 'myself') assertRead(sqlite, id, { move: 'start', seen })
}
