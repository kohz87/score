import {
  AgentIdSchema,
  TaskNeedKindSchema,
  TaskOutcomeSchema,
  type TaskDetail,
  type TaskSummary,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { mainAgent } from '../main-agent/main.ts'
import { parseSteps } from '../steps.ts'
import { projectedTasks, projectTask, taskSummary, taskWithApproval } from '../tasks.ts'
import { badgeOfRow, columnOfRow, needOf } from './needs.ts'
import { TASK_STATES } from './states.ts'

// Reading the tasks Score keeps, and `project`, which puts a row's picture into `task_projections`.

const SHOWN_LINES = 200

const Flag = z.int().transform((value) => value === 1)
const TaskRowSchema = z.object({
  id: z.string(),
  n: z.int(),
  title: z.string(),
  body: z.string(),
  status: z.enum(TASK_STATES),
  assignee: AgentIdSchema.nullable(),
  room_id: z.string().nullable(),
  created_by: z.string(),
  /** Where it came from; the table's CHECK holds the words. */
  origin: z.string(),
  wanted: Flag,
  job_id: z.string().nullable(),
  message_id: z.string().nullable(),
  run_id: z.string().nullable(),
  tries: z.int(),
  note: z.string().nullable(),
  revision: z.int(),
  answer: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  /** Why it waits for the person's Start. */
  asks_start: z.enum(['outside', 'rule', 'chain', 'origin']).nullable(),
  began: z.enum(['schedule', 'outside']).nullable(),
  outcome: TaskOutcomeSchema.nullable(),
  need: TaskNeedKindSchema.exclude(['start']).nullable(),
  choices: z.string().nullable(),
  check_result: Flag,
  result_new: Flag,
  asks_giver: Flag,
  waits: Flag,
  depth: z.int(),
  root: z.string().nullable(),
})
export type TaskRow = z.infer<typeof TaskRowSchema>

const LinkRowSchema = z.object({ id: z.string(), n: z.int(), open: z.int() })

export function readTaskRow(sqlite: DatabaseSync, id: string): TaskRow | undefined {
  const row = sqlite.prepare('SELECT * FROM score_tasks WHERE id = ?').get(id)
  return row === undefined ? undefined : TaskRowSchema.parse(row)
}
export function needTask(sqlite: DatabaseSync, id: string): TaskRow {
  const row = readTaskRow(sqlite, id)
  if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that task.')
  return row
}
const rowsWhere = (sqlite: DatabaseSync, where: string): TaskRow[] =>
  z.array(TaskRowSchema).parse(sqlite.prepare(`SELECT * FROM score_tasks WHERE ${where}`).all())

/**
 * What may start next, oldest first: of each agent that is free the oldest ready task for each chat, as the ones behind it
 * have to wait for it anyway. `without`: these make way. Ids only, so that a row nobody can read stops no other.
 */
export const nextReady = (sqlite: DatabaseSync, without: Iterable<string>): string[] =>
  sqlite
    .prepare(
      `SELECT id FROM (
         SELECT id, created_at, n, row_number() OVER (PARTITION BY assignee, room_id ORDER BY created_at, n) AS place
         FROM score_tasks t WHERE status = 'ready' AND assignee IS NOT NULL
           AND id NOT IN (SELECT value FROM json_each(?))
           AND assignee NOT IN (SELECT assignee FROM score_tasks WHERE status = 'running' AND waits = 0 AND assignee IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM brief_tasks b JOIN briefs r ON r.id = b.brief_id
             WHERE b.task_id = t.id AND r.paused_at IS NOT NULL)
       ) WHERE place = 1 ORDER BY created_at, n`,
    )
    .all(JSON.stringify([...without]))
    .map((row) => String(row['id']))
export const runningIds = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare("SELECT id FROM score_tasks WHERE status = 'running' ORDER BY n")
    .all()
    .map((row) => String(row['id']))
/** Those that need the person and whose picture is from before 0158: it doesn't say why. */
export const oldPictures = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare(
      `SELECT t.id FROM score_tasks t JOIN task_projections p ON p.id = t.id
       WHERE (t.status IN ('review', 'blocked') OR t.asks_start IS NOT NULL) AND json_type(p.detail, '$.need') IS NULL ORDER BY t.n`,
    )
    .all()
    .map((row) => String(row['id']))
export const runningTasks = (sqlite: DatabaseSync): TaskRow[] =>
  rowsWhere(sqlite, "status = 'running' ORDER BY n")

// A task that was done stays done for the others when it is archived later: `completed_at` keeps that.
export const parentsOf = (sqlite: DatabaseSync, id: string) =>
  z.array(LinkRowSchema).parse(
    sqlite
      .prepare(
        `SELECT t.id, t.n, t.completed_at IS NULL AS open FROM score_task_links l
         JOIN score_tasks t ON t.id = l.depends_on WHERE l.task_id = ? ORDER BY t.n`,
      )
      .all(id),
  )
export const childrenOf = (sqlite: DatabaseSync, id: string): TaskRow[] =>
  z.array(TaskRowSchema).parse(
    sqlite
      .prepare(
        `SELECT t.* FROM score_task_links l JOIN score_tasks t ON t.id = l.task_id
         WHERE l.depends_on = ? ORDER BY t.n`,
      )
      .all(id),
  )
/**
 * Whether an agent made the task, or one that it waits for over any number of tasks: their results stand in what its agent is
 * told. A task that isn't there counts as one.
 */
export const isAgentMade = (sqlite: DatabaseSync, id: string): boolean =>
  sqlite
    .prepare(
      `WITH RECURSIVE up(id) AS (SELECT ?
         UNION SELECT l.depends_on FROM score_task_links l JOIN up ON l.task_id = up.id)
       SELECT 1 FROM up LEFT JOIN score_tasks t ON t.id = up.id WHERE t.id IS NULL OR t.origin = 'agent' LIMIT 1`,
    )
    .get(id) !== undefined
export const isOpen = (sqlite: DatabaseSync, id: string) =>
  parentsOf(sqlite, id).some((parent) => parent.open === 1)

export const agentIdOf = (author: string) => (author === 'score' ? null : author)

function activityOf(sqlite: DatabaseSync, id: string): TaskDetail['activity'] {
  return z
    .array(z.object({ at: z.string(), author: z.string(), text: z.string() }))
    .parse(
      sqlite
        .prepare(
          `SELECT at, author, text FROM score_task_activity WHERE task_id = ? ORDER BY n DESC LIMIT ${SHOWN_LINES}`,
        )
        .all(id),
    )
    .map((line) => ({ at: line.at, agentId: agentIdOf(line.author), text: line.text }))
}

/** How long the last try took, or has taken so far; the wait for a person afterwards isn't work. */
function elapsedOf(sqlite: DatabaseSync, row: TaskRow, now: string): number | null {
  if (row.started_at === null) return null
  const { at } = z
    .object({ at: z.string().nullable() })
    .parse(
      sqlite
        .prepare(
          "SELECT max(at) AS at FROM score_task_activity WHERE task_id = ? AND kind IN ('finish', 'fail', 'stop')",
        )
        .get(row.id),
    )
  const end = row.status === 'running' ? now : (at ?? row.updated_at)
  return Math.max(0, Math.floor((Date.parse(end) - Date.parse(row.started_at)) / 1000))
}

/** The chat where an agent made a task that waits for the person's Start; Home shows its own under the reply that gave it. */
function askedIn(sqlite: DatabaseSync, id: string): { askedIn?: string } {
  const room = sqlite
    .prepare('SELECT room_id AS room FROM passed_tasks WHERE task_id = ? AND job_id IS NOT ?')
    .get(id, mainAgent(sqlite)?.jobId ?? null)?.['room']
  return typeof room === 'string' ? { askedIn: room } : {}
}

function detailOf(sqlite: DatabaseSync, row: TaskRow, now: string): TaskDetail {
  const parents = parentsOf(sqlite, row.id)
  const steps = parseSteps(row.body)
  return {
    id: row.id,
    key: `T-${row.n}`,
    title: row.title,
    column: columnOfRow(row),
    hermesStatus: row.status,
    assignee: row.assignee,
    reviewer: null,
    roomId: row.room_id,
    badge: badgeOfRow(
      row,
      parents.filter((parent) => parent.open === 1).map((parent) => `T-${parent.n}`),
    ),
    progress:
      row.status === 'running' && steps.length
        ? steps.filter((step) => step.done).length / steps.length
        : null,
    elapsedSec: elapsedOf(sqlite, row, now),
    note: row.note,
    updatedAt: row.updated_at,
    by: 'score',
    jobId: row.job_id,
    outcome: row.outcome,
    need: needOf(row),
    ...(row.asks_start === null ? {} : askedIn(sqlite, row.id)),
    resultNew: row.result_new,
    check: row.check_result,
    body: row.body,
    createdBy: row.created_by,
    steps,
    activity: activityOf(sqlite, row.id),
    pendingApproval: null,
    dependsOn: parents.map((parent) => parent.id),
    blocks: childrenOf(sqlite, row.id).map((child) => child.id),
    runIds: row.run_id === null ? [] : [row.run_id],
    completedAt: row.completed_at,
  }
}

export function getTask(sqlite: DatabaseSync, id: string, now: string): TaskDetail | undefined {
  const row = readTaskRow(sqlite, id)
  return row && taskWithApproval(sqlite, detailOf(sqlite, row, now), Date.parse(now))
}

export interface ScoreTaskFilter {
  room?: string | undefined
  agent?: string | undefined
  needsYou?: boolean | undefined
  column?: TaskSummary['column'] | undefined
  includeArchived?: boolean | undefined
}
export function listTasks(
  sqlite: DatabaseSync,
  filter: ScoreTaskFilter,
  now: string,
): TaskSummary[] {
  const ids = z
    .array(z.object({ id: z.string() }))
    .parse(
      sqlite
        .prepare(
          `SELECT id FROM score_tasks WHERE (?1 IS NULL OR room_id = ?1) AND (?2 IS NULL OR assignee = ?2)
             AND (?3 = 1 OR status != 'archived')`,
        )
        .all(filter.room ?? null, filter.agent ?? null, filter.includeArchived ? 1 : 0),
    )
    .map((row) => row.id)
  // The column comes after the approvals: a task with an open card is in Needs you, whatever its row says.
  return projectedTasks(sqlite, Date.parse(now), ids)
    .filter(
      (task) =>
        (!filter.needsYou || task.column === 'needs_you' || Boolean(task.need)) &&
        (!filter.column || task.column === filter.column),
    )
    .map(taskSummary)
}

export function project(sqlite: DatabaseSync, id: string, now: string): DomainEventDraft {
  sqlite.prepare('UPDATE score_tasks SET revision = revision + 1 WHERE id = ?').run(id)
  const row = needTask(sqlite, id)
  const detail = detailOf(sqlite, row, now)
  if (!projectTask(sqlite, detail, row.revision, null))
    throw new Error(`The picture of ${id} is newer than its row`)
  return {
    type: 'task.upserted',
    data: taskSummary(taskWithApproval(sqlite, detail, Date.parse(now))),
  }
}
