import type { TaskDetail } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { redact } from '../../redact.ts'
import { carryStart } from './chain.ts'
import { waitingGiver } from './given-work.ts'
import { agentIdOf, childrenOf, getTask, isOpen, needTask, project, readTaskRow, standing, type TaskRow } from './rows.ts' // prettier-ignore
import { nextState } from './states.ts'

// What every write to a task has in common; `store.ts`, `moves.ts` and `start.ts` are the writes. A write ends with `project`:
// `task_projections` holds the picture all readers of tasks use, so it changes in the same transaction as the row.

const MAX_DEPENDS = 20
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
  /** Those of which only the picture is another one: it says how a task they wait for stands. */
  redrawn: Set<string>
  lines: DomainEventDraft[]
}
export function writing(
  sqlite: DatabaseSync,
  now: string,
  id: string,
  change: (w: Write) => void,
): TaskWrite {
  if (!sqlite.isTransaction) throw new Error('Task writes require a transaction')
  const w: Write = { sqlite, now, touched: new Set([id]), redrawn: new Set(), lines: [] }
  const before = readTaskRow(sqlite, id)?.updated_at
  change(w)
  // Each write moves it on, also two in one millisecond: whoever edits what they read before is told by it (`seen`).
  if (before !== undefined && now <= before)
    sqlite
      .prepare('UPDATE score_tasks SET updated_at = ? WHERE id = ?')
      .run(new Date(Date.parse(before) + 1).toISOString(), id)
  const drafts = [...w.touched].map((touched) => project(sqlite, touched, now))
  for (const touched of w.touched) {
    const giver = waitingGiver(sqlite, touched)
    if (giver !== null) w.redrawn.add(giver)
  }
  for (const other of w.redrawn)
    if (!w.touched.has(other)) drafts.push(project(sqlite, other, now, true))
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

/** New links only to tasks Score keeps that aren't archived; checked before the first write. */
export function checkParents(
  sqlite: DatabaseSync,
  ids: string[],
  known: ReadonlySet<string>,
): void {
  if (ids.length > MAX_DEPENDS) throw bad(`A task can wait for at most ${MAX_DEPENDS} other tasks.`)
  for (const id of ids) {
    if (known.has(id)) continue
    const parent = readTaskRow(sqlite, id)
    if (!parent) throw bad('Couldn’t find a task it should wait for.')
    if (parent.status === 'archived') throw bad(`T-${parent.n} is archived.`)
  }
}
export function checkCircle(sqlite: DatabaseSync, id: string, parents: string[]): void {
  const found = sqlite
    .prepare(
      `WITH RECURSIVE up(id) AS (SELECT value FROM json_each(?)
         UNION SELECT l.depends_on FROM score_task_links l JOIN up ON l.task_id = up.id)
       SELECT 1 FROM up WHERE id = ?`,
    )
    .get(JSON.stringify(parents), id)
  if (found) throw conflict('These tasks would wait for each other.')
}
export function link(w: Write, id: string, parents: string[]): void {
  const insert = w.sqlite.prepare(
    'INSERT INTO score_task_links (task_id, depends_on) VALUES (?, ?)',
  )
  for (const parent of parents) {
    insert.run(id, parent)
    w.redrawn.add(parent)
  }
}
export function unlink(w: Write, id: string, parents: string[]): void {
  const drop = w.sqlite.prepare('DELETE FROM score_task_links WHERE task_id = ? AND depends_on = ?')
  for (const parent of parents) {
    drop.run(id, parent)
    w.redrawn.add(parent)
  }
}

/**
 * After what it waits for changed: ready or not. Silent, because the state follows from facts shown elsewhere. Only another state
 * is a change of its own; else its picture is drawn anew, as that of a task somebody links to.
 */
export function settle(w: Write, id: string): void {
  const row = needTask(w.sqlite, id)
  const to = nextState(row.status, 'free', { open: isOpen(w.sqlite, id), wanted: row.wanted })
  if (to === null || to === row.status) return void w.redrawn.add(id)
  w.touched.add(id)
  w.sqlite
    .prepare('UPDATE score_tasks SET status = ?, updated_at = ? WHERE id = ?')
    .run(to, w.now, id)
}

/**
 * What a task leaves stands in what the ones after it are told. Whoever has read that and is about to press Start has to read it
 * again (`assertAsRead`).
 */
function readAnew(w: Write, before: TaskRow, after: TaskRow): void {
  const words = ({ title, note, completed_at }: TaskRow) =>
    JSON.stringify([title, note, completed_at === null])
  if (words(before) === words(after)) return
  const changed = w.sqlite
    .prepare(
      `UPDATE score_tasks SET updated_at = max(?, strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'))
       WHERE id IN (SELECT task_id FROM score_task_links WHERE depends_on = ?)
         AND (late_at IS NOT NULL OR (asks_start IS NOT NULL AND wanted = 0)) RETURNING id`,
    )
    .all(w.now, before.id)
  for (const { id } of changed) w.redrawn.add(String(id))
}

/**
 * After a task changed: those that haven't begun and wait for it start, wait again, or say how it stands now. One that has
 * begun or ended had its result and stays as it is.
 */
export function tellChildren(w: Write, before: TaskRow): void {
  const after = needTask(w.sqlite, before.id)
  readAnew(w, before, after)
  const done = (before.completed_at === null) !== (after.completed_at === null)
  const ended = (before.ended_at === null) !== (after.ended_at === null)
  if (!done && !ended && standing(before) === standing(after)) return
  for (const child of childrenOf(w.sqlite, before.id)) {
    if (!['todo', 'ready', 'scheduled', 'blocked'].includes(child.status)) continue
    if (child.start_rule === 'ended' ? ended : done) {
      const asks = carryStart(w.sqlite, child.id, w.now)
      if (asks) w.touched.add(child.id)
      settle(w, child.id)
    } else w.redrawn.add(child.id)
  }
}
