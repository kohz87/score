import { createHash, randomUUID } from 'node:crypto'
import { AgentIdSchema, type TaskStep, type TaskWhen } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import { writeSteps } from '../steps.ts'
import type { WorkOrigin } from '../work/origin.ts'
import { childrenOf, getTask, isOpen, needTask, parentsOf, type TaskRow } from './rows.ts'
import { nextState, refusal, saidOf, STARTS, type TaskMove } from './states.ts'
import { changeStart, planStart, startTime, type Wait } from './start.ts'
import { bad, checkCircle, checkParents, conflict, link, say, settle, stored, tellChildren, unlink, writing, type TaskWrite, type Write } from './writing.ts' // prettier-ignore

export type { TaskWrite }

// The tasks Score keeps (RT.R5-4), and every write to them; `rows.ts` reads them, and no other file has SQL on
// score_tasks, score_task_links or score_task_activity. Every write ends with `project`: `task_projections` holds the
// picture all readers of tasks use, so it changes in the same transaction as the row. All writes need the caller's
// transaction and hand back the events to send.

const MAX_BODY = 32_000
const MAX_NOTE = 4_000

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
  /** Not before a time, after other tasks, or both (decision 229); in place of `dependsOn`. */
  when?: Wait | undefined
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
  if ((req.wanted || req.when?.at !== undefined) && assignee === null)
    throw bad('Choose who does this task first.')
  if (req.roomId && !sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(req.roomId))
    throw bad('Couldn’t find that room.')
  const parents = [...new Set(req.when?.after ?? req.dependsOn ?? [])]
  checkParents(sqlite, parents, new Set())
  const time = startTime(req.when ?? {}, now)
  const id = `st_${randomUUID()}`
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        `INSERT INTO score_tasks (id, n, title, body, status, assignee, room_id, created_by, origin, origin_key, wanted, began,
           start_at, start_zone, start_by, start_rule, revision, created_at, updated_at)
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
        time.at,
        time.zone,
        time.at !== null || parents.length ? req.createdBy : null,
        req.when?.rule ?? 'done',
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
    settle(w, id)
  })
}
export interface TaskChange {
  title?: string | undefined
  body?: string | undefined
  steps?: TaskStep[] | undefined
  assignee?: string | undefined
  /** All the tasks it waits for, in place of the old ones. */
  dependsOn?: string[] | undefined
  /** When it starts, in place of what was chosen before (decision 229). */
  when?: TaskWhen | undefined
  /** Its `updated_at` as the person read it. */
  seen?: string | undefined
}

export function patchTask(
  sqlite: DatabaseSync,
  id: string,
  req: TaskChange,
  now: string,
): TaskWrite {
  const row = needTask(sqlite, id)
  if (req.seen !== undefined && req.seen !== row.updated_at)
    throw new HttpError(
      409,
      'task_changed',
      'This task was changed since you read it. Read it again.',
    )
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
  const plan = req.when && planStart(sqlite, { ...row, assignee }, req.when, now)
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        'UPDATE score_tasks SET title = ?, body = ?, assignee = ?, updated_at = ? WHERE id = ?',
      )
      .run(title, body, assignee, now, id)
    if (assignee !== row.assignee) say(w, id, 'assigned', `Given to ${assignee}`, 'you')
    if (added.length || removed.length) {
      unlink(w, id, removed)
      link(w, id, added)
      settle(w, id)
    }
    if (plan) changeStart(w, plan)
  })
}

/** What the person can do about it. */
const LOST = 'Start this one without it, or choose when it starts.'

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
  return ['start', 'unblock', 'begin', 'reopen', 'restart'].includes(move) ? null : row.note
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
         completed_at = CASE ?1 WHEN 'done' THEN ?4 WHEN 'archived' THEN completed_at END, began = iif(?5, NULL, began),
         ended_at = CASE WHEN ?6 THEN coalesce(ended_at, ?4) WHEN ?1 = 'archived' THEN ended_at END, late_at = NULL,
         start_at = iif(?1 IN ('todo', 'scheduled', 'blocked') AND ?7, start_at, NULL),
         due_at = iif(?1 IN ('todo', 'ready', 'scheduled', 'running'), due_at, NULL) WHERE id = ?8`,
    )
    // A person who starts it makes it theirs. What they stopped has not come to an end: nothing may go on after it by itself.
    .run(to, Number(starts || (row.wanted && move !== 'reopen')), noteAfter(row, move, text), now, Number(starts && author === 'you'), Number(to === 'review' || to === 'done' || (move === 'fail' && author !== 'you')), Number(move !== 'reopen'), row.id) // prettier-ignore
  say(w, row.id, move, text?.trim() ? text : saidOf(row.status, move), author)
  // Archived without having come to what they wait for: nothing may wait for it for ever.
  if (to === 'archived')
    for (const child of childrenOf(sqlite, row.id)) {
      if ((child.start_rule === 'ended' ? row.ended_at : row.completed_at) !== null) continue
      unlink(w, child.id, [row.id])
      const lost = child.wanted && (child.status === 'todo' || child.status === 'scheduled')
      if (lost) apply(w, child, 'block', 'blocked', { text: `T-${row.n} was archived. ${LOST}` })
      else settle(w, child.id)
    }
  tellChildren(w, row)
}

/** The person skipped its call in "Next up": nobody wants it any more, so no later wake queues it again. */
export function unwantTask(sqlite: DatabaseSync, id: string, now: string): TaskWrite {
  const row = needTask(sqlite, id)
  if (!row.wanted || !['todo', 'ready', 'scheduled'].includes(row.status))
    return { task: getTask(sqlite, id, now)!, drafts: [] }
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        `UPDATE score_tasks SET wanted = 0, start_at = NULL, due_at = NULL, updated_at = ?,
           status = CASE status WHEN 'ready' THEN 'todo' ELSE status END WHERE id = ?`,
      )
      .run(now, id)
    settle(w, id)
    say(w, id, 'skipped', 'Skipped', 'you')
    tellChildren(w, row)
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
      .prepare(
        // Its agent has begun: it isn't late any more.
        `UPDATE score_tasks SET run_id = ?1, due_at = iif(?1 IS NULL, due_at, NULL), answer = ?2, updated_at = ?3 WHERE id = ?4`,
      )
      .run(
        work.runId ?? row.run_id,
        work.answer === undefined ? row.answer : JSON.stringify(work.answer),
        now,
        id,
      )
  })
}
