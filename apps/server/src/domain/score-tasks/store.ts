import { createHash, randomUUID } from 'node:crypto'
import { AgentIdSchema, type TaskDetail, type TaskStep } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { redact } from '../../redact.ts'
import { writeSteps } from '../steps.ts'
import type { WorkOrigin } from '../work/origin.ts'
import {
  agentIdOf,
  childrenOf,
  getTask,
  isOpen,
  needTask,
  parentsOf,
  project,
  readTaskRow,
  type TaskRow,
} from './rows.ts'
import { nextState, refusal, STARTS, type TaskMove } from './states.ts'

// The tasks Score keeps (RT.R5-4), and every write to them; `rows.ts` reads them, and no other file has SQL on
// score_tasks, score_task_links or score_task_activity. Every write ends with `project`: `task_projections` holds the
// picture all readers of tasks use, so it changes in the same transaction as the row. All writes need the caller's
// transaction and hand back the events to send.

const MAX_DEPENDS = 20
const MAX_BODY = 32_000
const MAX_LINE = 2_000
const MAX_NOTE = 4_000

export interface TaskWrite {
  task: TaskDetail
  drafts: DomainEventDraft[]
}

const Text = z.string().refine((value) => !value.includes('\0'))
const TitleSchema = Text.pipe(z.string().trim().min(1).max(1000))
const BodySchema = Text.pipe(z.string().max(MAX_BODY))

const conflict = (message: string, details?: unknown) =>
  new HttpError(409, 'conflict', message, details)
const bad = (message: string) => new HttpError(400, 'bad_request', message)
/** Redacted first: a cut before it could leave half a secret that no pattern knows. */
const stored = (text: string, max: number) => {
  const clean = redact(text)
  return clean.length <= max ? clean : clean.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
}
function titleOf(value: string): string {
  const title = TitleSchema.safeParse(value)
  if (!title.success)
    throw bad(
      value.trim() ? 'That title can’t be used. Make it shorter.' : 'Give the task a title.',
    )
  return stored(title.data, 1000)
}

/** One write: what it touched, projected once each at the end, in the order it was touched. */
interface Write {
  sqlite: DatabaseSync
  now: string
  touched: Set<string>
  lines: DomainEventDraft[]
}
function writing(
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

function say(w: Write, id: string, kind: string, text: string, author: string): void {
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
           revision, created_at, updated_at)
         SELECT ?, coalesce(max(n), 0) + 1, ?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?, 0, ?, ? FROM score_tasks`,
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
        'UPDATE score_tasks SET title = ?, body = ?, assignee = ?, updated_at = ? WHERE id = ?',
      )
      .run(title, body, assignee, now, id)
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

const SAYS: Record<TaskMove, string> = {
  start: 'Started',
  begin: 'Work began',
  finish: 'Finished',
  fail: 'The work ended without a result',
  block: 'Blocked',
  unblock: 'Unblocked',
  request_review: 'Put up for review',
  request_changes: 'Changes requested',
  complete: 'Marked done',
  archive: 'Archived',
  park: 'Paused',
  unpark: 'Resumed',
  depend: 'Waits for another task',
  free: 'Nothing it waits for is open',
}

/** After its links changed: ready or not. Silent, because the state follows from facts shown elsewhere. */
function settle(w: Write, id: string, move: 'depend' | 'free'): void {
  const row = needTask(w.sqlite, id)
  w.touched.add(id)
  const to = nextState(row.status, move, { open: isOpen(w.sqlite, id), wanted: row.wanted })
  if (to !== null && to !== row.status)
    w.sqlite
      .prepare('UPDATE score_tasks SET status = ?, updated_at = ? WHERE id = ?')
      .run(to, w.now, id)
}

export interface MoveFacts {
  text?: string | undefined
  /** `you`, an agent, or Score itself (default). */
  author?: string | undefined
  /** Only with `begin`: the job and the opening message that do it. */
  work?: { jobId: string; messageId: string } | undefined
  /** Only with `finish`: nobody said that it is done, so a person looks first, also at a step of a plan. */
  unsaid?: boolean | undefined
}

export function moveTask(
  sqlite: DatabaseSync,
  id: string,
  move: TaskMove,
  now: string,
  facts: MoveFacts = {},
): TaskWrite {
  const row = needTask(sqlite, id)
  const to = target(sqlite, row, move, facts.unsaid)
  if (to === null) throw conflict(refusal(row.status, move), { hermesStatus: row.status })
  if (STARTS.has(move) && row.assignee === null) throw conflict('Choose who does this task first.')
  if (move === 'start' && to === row.status && row.wanted)
    return { task: getTask(sqlite, id, now)!, drafts: [] }
  return writing(sqlite, now, id, (w) => apply(w, row, move, to, facts))
}

function target(
  sqlite: DatabaseSync,
  row: TaskRow,
  move: TaskMove,
  unsaid?: boolean,
): TaskRow['status'] | null {
  const facts = { open: isOpen(sqlite, row.id), wanted: row.wanted }
  const to = nextState(row.status, move, facts)
  // The next step of a plan waits for this one, not for a person (question 1 of the overview).
  return move === 'finish' &&
    to === 'review' &&
    !unsaid &&
    row.origin === 'plan' &&
    childrenOf(sqlite, row.id).some((child) => child.status !== 'archived')
    ? nextState(to, 'complete', facts)
    : to
}

function noteAfter(row: TaskRow, move: TaskMove, text: string | undefined): string | null {
  const said = text?.trim() ? stored(text, MAX_NOTE) : null
  if (move === 'block' || move === 'fail' || move === 'finish') return said
  if (move === 'complete' || move === 'request_review' || move === 'request_changes')
    return said ?? row.note
  return move === 'start' || move === 'unblock' || move === 'begin' ? null : row.note
}

function apply(
  w: Write,
  row: TaskRow,
  move: TaskMove,
  to: TaskRow['status'],
  { text, author = 'score', work }: MoveFacts,
): void {
  const { sqlite, now } = w
  if (move === 'begin' && !work) throw new Error('A task begins with its job and opening message')
  const starts = STARTS.has(move)
  w.touched.add(row.id)
  // The job first: the database takes no running task without it.
  if (work)
    sqlite
      .prepare(
        `UPDATE score_tasks SET job_id = ?, message_id = ?, run_id = NULL, tries = tries + 1, started_at = ? WHERE id = ?`,
      )
      .run(work.jobId, work.messageId, now, row.id)
  sqlite
    .prepare(
      `UPDATE score_tasks SET status = ?, wanted = ?, note = ?, answer = NULL, updated_at = ?,
         completed_at = CASE WHEN ?1 = 'done' THEN ?4 ELSE completed_at END, began = iif(?, NULL, began) WHERE id = ?`,
    )
    // The last flag: a person who starts it makes it theirs.
    .run(to, Number(row.wanted || starts), noteAfter(row, move, text), now, Number(starts && author === 'you'), row.id) // prettier-ignore
  say(w, row.id, move, text?.trim() ? text : SAYS[move], author)
  if (to === 'done') for (const child of childrenOf(sqlite, row.id)) settle(w, child.id, 'free')
  // Archived without being done: nothing may wait for it for ever.
  if (to === 'archived' && row.completed_at === null)
    for (const child of childrenOf(sqlite, row.id)) {
      sqlite
        .prepare('DELETE FROM score_task_links WHERE task_id = ? AND depends_on = ?')
        .run(child.id, row.id)
      const lost = child.wanted && (child.status === 'todo' || child.status === 'scheduled')
      if (lost) apply(w, child, 'block', 'blocked', { text: `T-${row.n} was archived.` })
      else settle(w, child.id, 'free')
    }
}

/** The person skipped its call in "Next up": nobody wants it any more, so no later wake queues it again. */
export function unwantTask(sqlite: DatabaseSync, id: string, now: string): TaskWrite {
  const row = needTask(sqlite, id)
  if (!row.wanted || !['todo', 'ready', 'scheduled'].includes(row.status))
    return { task: getTask(sqlite, id, now)!, drafts: [] }
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        `UPDATE score_tasks SET wanted = 0, updated_at = ?,
           status = CASE status WHEN 'ready' THEN 'todo' ELSE status END WHERE id = ?`,
      )
      .run(now, id)
    say(w, id, 'skipped', 'Skipped', 'you')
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

/** What the running work says about itself: its run once the turn starts, and the agent's answer (kept until it is quiet). */
export function noteWork(
  sqlite: DatabaseSync,
  id: string,
  work: { runId?: string; answer?: unknown },
  now: string,
): TaskWrite {
  const row = needTask(sqlite, id)
  if (row.status !== 'running') throw conflict('This task isn’t being worked on.')
  return writing(sqlite, now, id, () => {
    sqlite
      .prepare('UPDATE score_tasks SET run_id = ?, answer = ?, updated_at = ? WHERE id = ?')
      .run(
        work.runId ?? row.run_id,
        work.answer === undefined ? row.answer : JSON.stringify(work.answer),
        now,
        id,
      )
  })
}
