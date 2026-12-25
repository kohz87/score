import { createHash, randomUUID } from 'node:crypto'
import { AgentIdSchema, type TaskStep } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import { writeSteps } from '../steps.ts'
import type { WorkOrigin } from '../work/origin.ts'
import { checksByDefault } from './check-default.ts'
import type { AsksStart } from './needs.ts'
import { getTask, needTask, parentsOf, readTaskRow } from './rows.ts'
import { nextState, refusal } from './states.ts'
import { bad, conflict, say, settle, stored, writing, type TaskWrite, type Write } from './write.ts'

export { markTask, moveTask, noteWork, unwantTask, type MoveFacts } from './moves.ts'
export type { TaskWrite } from './write.ts'

// The tasks Score keeps (RT.R5-4), and every write to them (the moves in `moves.ts`); `rows.ts` reads them, and no other file writes
// score_tasks, score_task_links or score_task_activity. Every write ends with `project`: `task_projections` holds the
// picture all readers of tasks use, so it changes in the same transaction as the row. All writes need the caller's
// transaction and hand back the events to send.

const MAX_DEPENDS = 20
const MAX_BODY = 32_000

const Text = z.string().refine((value) => !value.includes('\0'))
const TitleSchema = Text.pipe(z.string().trim().min(1).max(1000))
const BodySchema = Text.pipe(z.string().max(MAX_BODY))

function titleOf(value: string): string {
  const title = TitleSchema.safeParse(value)
  if (!title.success)
    throw bad(
      value.trim() ? 'That title can’t be used. Make it shorter.' : 'Give the task a title.',
    )
  return stored(title.data, 1000)
}

/** New links only to tasks Score keeps that aren't archived; checked before the first write. */
function checkParents(sqlite: DatabaseSync, ids: string[], known: ReadonlySet<string>): void {
  if (ids.length > MAX_DEPENDS) throw bad(`A task can wait for at most ${MAX_DEPENDS} other tasks.`)
  for (const id of ids) {
    if (known.has(id)) continue
    const parent = readTaskRow(sqlite, id)
    if (!parent) throw bad('Couldn’t find a task it should wait for.')
    if (parent.status === 'archived') throw bad(`T-${parent.n} is archived.`)
  }
}
function checkCircle(sqlite: DatabaseSync, id: string, parents: string[]): void {
  const found = sqlite
    .prepare(
      `WITH RECURSIVE up(id) AS (SELECT value FROM json_each(?)
         UNION SELECT l.depends_on FROM score_task_links l JOIN up ON l.task_id = up.id)
       SELECT 1 FROM up WHERE id = ?`,
    )
    .get(JSON.stringify(parents), id)
  if (found) throw conflict('These tasks would wait for each other.')
}
function link(w: Write, id: string, parents: string[]): void {
  const insert = w.sqlite.prepare(
    'INSERT INTO score_task_links (task_id, depends_on) VALUES (?, ?)',
  )
  for (const parent of parents) {
    insert.run(id, parent)
    w.touched.add(parent)
  }
}

function bodyOf(old: string, body?: string, steps?: TaskStep[]): string {
  const base = body === undefined ? old : BodySchema.parse(body)
  const next = steps === undefined ? base : writeSteps(base, steps)
  if (next.length > Math.max(MAX_BODY, base.length)) throw bad('That description is too long.')
  return redact(next)
}

const intentId = (key: string) => `score-task-create:${key}`
function taskOfKey(sqlite: DatabaseSync, key: string) {
  const row = sqlite
    .prepare(
      `SELECT t.id, json_extract(i.payload, '$.requestHash') AS digest FROM score_tasks t
       LEFT JOIN command_intents i ON i.id = ? WHERE t.origin_key = ?`,
    )
    .get(intentId(key), key)
  return z.object({ id: z.string(), digest: z.string().nullable() }).optional().parse(row)
}

export interface NewTask {
  title: string
  body?: string | undefined
  assignee?: string | undefined
  roomId?: string | undefined
  dependsOn?: string[] | undefined
  steps?: string[] | undefined
  /** `you`, or the agent that made it. */
  createdBy: string
  origin: 'person' | 'agent' | 'plan'
  /** Start it as soon as nothing it waits for is open. */
  wanted: boolean
  /** Set when no person stands behind the work it was made in (`work/origin.ts`). */
  began?: Exclude<WorkOrigin, 'person'> | undefined
  /** An agent made it, and it waits for the person's Start; its card says why. */
  asksStart?: AsksStart | undefined
  /** The person looks at the result before it is done. */
  check?: boolean | undefined
  /** How many agents passed it on since a person had a hand in it, and what that goes back to. */
  depth?: number | undefined
  root?: string | undefined
  /** The idempotency key: the same create sent again gives the task that exists. */
  key?: string | undefined
}

export function createTask(sqlite: DatabaseSync, req: NewTask, now: string): TaskWrite {
  const { key, ...rest } = req
  const digest = createHash('sha256')
    .update(
      JSON.stringify(
        Object.entries(rest)
          .filter(([, value]) => value !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
    )
    .digest('hex')
  if (key !== undefined) {
    const known = taskOfKey(sqlite, key)
    if (known) {
      if (known.digest !== null && known.digest !== digest)
        throw new HttpError(
          409,
          'idempotency_conflict',
          'That request was already used for a different task.',
        )
      return { task: getTask(sqlite, known.id, now)!, drafts: [] }
    }
  }
  const title = titleOf(req.title)
  const body = bodyOf(
    '',
    req.body ?? '',
    req.steps?.map((text, index) => ({ id: String(index), text, done: false })),
  )
  const assignee = req.assignee === undefined ? null : AgentIdSchema.parse(req.assignee)
  if (req.wanted && assignee === null) throw bad('Choose who does this task first.')
  if (req.roomId && !sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(req.roomId))
    throw bad('Couldn’t find that room.')
  const parents = [...new Set(req.dependsOn ?? [])]
  checkParents(sqlite, parents, new Set())
  const id = `st_${randomUUID()}`
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        `INSERT INTO score_tasks (id, n, title, body, status, assignee, room_id, created_by, origin, origin_key, wanted, began,
           asks_start, check_result, depth, root, revision, created_at, updated_at)
         SELECT ?, coalesce(max(n), 0) + 1, ?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ? FROM score_tasks`,
      )
      .run(
        id,
        title,
        body,
        assignee,
        req.roomId ?? null,
        req.createdBy,
        req.origin,
        key ?? null,
        Number(req.wanted),
        req.began ?? null,
        req.asksStart ?? null,
        Number(req.check ?? (req.createdBy === 'you' && checksByDefault(sqlite))),
        req.depth ?? 0,
        req.root ?? null,
        now,
        now,
      )
    if (key !== undefined)
      sqlite
        .prepare(
          `INSERT INTO command_intents (id, kind, idempotency_key, payload, state, attempts, result, created_at, updated_at)
           VALUES (?1, 'score-task-create', ?1, ?2, 'accepted', 1, ?3, ?4, ?4)`,
        )
        .run(intentId(key), JSON.stringify({ requestHash: digest }), id, now)
    link(w, id, parents)
    say(w, id, 'created', 'Created', req.createdBy)
    settle(w, id, 'free')
  })
}
export interface TaskChange {
  title?: string | undefined
  body?: string | undefined
  steps?: TaskStep[] | undefined
  assignee?: string | undefined
  check?: boolean | undefined
  /** All the tasks it waits for, in place of the old ones. */
  dependsOn?: string[] | undefined
}

export function patchTask(
  sqlite: DatabaseSync,
  id: string,
  req: TaskChange,
  now: string,
): TaskWrite {
  const row = needTask(sqlite, id)
  if (row.status === 'archived') throw conflict(refusal('archived', 'start'))
  const title = req.title === undefined ? row.title : titleOf(req.title)
  const body =
    req.body === undefined && req.steps === undefined
      ? row.body
      : bodyOf(row.body, req.body, req.steps)
  const assignee = req.assignee === undefined ? row.assignee : AgentIdSchema.parse(req.assignee)
  if (assignee !== row.assignee && row.status === 'running') throw conflict('Stop the run first.')
  const old = new Set(parentsOf(sqlite, id).map((parent) => parent.id))
  const wished = new Set(req.dependsOn ?? old)
  const added = [...wished].filter((parent) => !old.has(parent))
  const removed = [...old].filter((parent) => !wished.has(parent))
  if (added.length || removed.length) {
    if (nextState(row.status, 'depend', { open: true, wanted: row.wanted }) === null)
      throw conflict(refusal(row.status, 'depend'))
    checkParents(sqlite, [...wished], old)
    checkCircle(sqlite, id, added)
  }
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        'UPDATE score_tasks SET title = ?, body = ?, assignee = ?, check_result = ?, updated_at = ? WHERE id = ?',
      )
      .run(title, body, assignee, Number(req.check ?? row.check_result), now, id)
    if (assignee !== row.assignee) say(w, id, 'assigned', `Given to ${assignee}`, 'you')
    if (!added.length && !removed.length) return
    const drop = sqlite.prepare('DELETE FROM score_task_links WHERE task_id = ? AND depends_on = ?')
    for (const parent of removed) {
      drop.run(id, parent)
      w.touched.add(parent)
    }
    link(w, id, added)
    settle(w, id, added.length ? 'depend' : 'free')
  })
}

export function commentTask(
  sqlite: DatabaseSync,
  id: string,
  text: string,
  author: string,
  now: string,
): TaskWrite {
  needTask(sqlite, id)
  if (!text.trim()) throw bad('Write something to comment.')
  return writing(sqlite, now, id, (w) => {
    sqlite.prepare('UPDATE score_tasks SET updated_at = ? WHERE id = ?').run(now, id)
    say(w, id, 'comment', text, author)
  })
}
