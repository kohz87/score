import type { TaskDetail } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { redact } from '../../redact.ts'
import { agentIdOf, getTask, isOpen, needTask, project } from './rows.ts'
import { nextState } from './states.ts'

// One write to the tasks Score keeps: what it touched, and the lines it adds. `store.ts` and `moves.ts` are its only users.

const MAX_LINE = 2_000

export interface TaskWrite {
  task: TaskDetail
  drafts: DomainEventDraft[]
}

export const conflict = (message: string, details?: unknown) =>
  new HttpError(409, 'conflict', message, details)
export const bad = (message: string) => new HttpError(400, 'bad_request', message)
/** Redacted first: a cut before it could leave half a secret that no pattern knows. */
export const stored = (text: string, max: number) => {
  const clean = redact(text)
  return clean.length <= max ? clean : clean.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
}
/** One write: what it touched, projected once each at the end, in the order it was touched. */
export interface Write {
  sqlite: DatabaseSync
  now: string
  touched: Set<string>
  lines: DomainEventDraft[]
}
export function writing(
  sqlite: DatabaseSync,
  now: string,
  id: string,
  change: (w: Write) => void,
): TaskWrite {
  if (!sqlite.isTransaction) throw new Error('Task writes require a transaction')
  const w: Write = { sqlite, now, touched: new Set([id]), lines: [] }
  change(w)
  const drafts = [...w.touched].map((touched) => project(sqlite, touched, now))
  return { task: getTask(sqlite, id, now)!, drafts: [...drafts, ...w.lines] }
}

export function say(w: Write, id: string, kind: string, text: string, author: string): void {
  const line = stored(text, MAX_LINE)
  w.sqlite
    .prepare(
      `INSERT INTO score_task_activity (task_id, n, at, author, kind, text)
       SELECT ?1, coalesce(max(n), 0) + 1, ?2, ?3, ?4, ?5 FROM score_task_activity WHERE task_id = ?1`,
    )
    .run(id, w.now, author, kind, line)
  w.lines.push({
    type: 'task.activity',
    data: { taskId: id, item: { at: w.now, agentId: agentIdOf(author), text: line } },
  })
}

/** After its links changed: ready or not. Silent, because the state follows from facts shown elsewhere. */
export function settle(w: Write, id: string, move: 'depend' | 'free'): void {
  const row = needTask(w.sqlite, id)
  w.touched.add(id)
  const to = nextState(row.status, move, { open: isOpen(w.sqlite, id), wanted: row.wanted })
  if (to !== null && to !== row.status)
    w.sqlite
      .prepare('UPDATE score_tasks SET status = ?, updated_at = ? WHERE id = ?')
      .run(to, w.now, id)
}
