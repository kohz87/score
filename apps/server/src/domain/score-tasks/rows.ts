import {
  taskNeedsPerson,
  AgentIdSchema,
  TaskNeedKindSchema,
  TaskOutcomeSchema,
  TaskWaitRuleSchema,
  type TaskDetail,
  type TaskStart,
  type TaskWaitRule,
  type TaskSummary,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { mainAgent } from '../main-agent/main.ts'
import { parseSteps } from '../steps.ts'
import { projectedTasks, projectTask, taskSummary, taskWithApproval } from '../tasks.ts'
import { gaveOut } from './given-work.ts'
import { badgeOfRow, columnOfRow, needOf } from './needs.ts'
import { READ_FIRST, readFirst } from './read-first.ts'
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
  /** Who began it; null: the person (`work/origin.ts`). */
  began: z.enum(['schedule', 'outside']).nullable(),
  /** A time still to come: until then it is as little ready as with a task it waits for (`start.ts`). */
  start_at: z.string().nullable(),
  start_zone: z.string().nullable(),
  start_by: z.string().nullable(),
  start_rule: TaskWaitRuleSchema,
  /** Its time, once it came, until its agent begins (`late.ts`). */
  due_at: z.string().nullable(),
  late_at: z.string().nullable(),
  ended_at: z.string().nullable(),
  /** Why it waits for the person's Start. */
  asks_start: z.enum(['outside', 'rule', 'chain', 'origin']).nullable(),
  outcome: TaskOutcomeSchema.nullable(),
  need: TaskNeedKindSchema.exclude(['start', 'late']).nullable(),
  choices: z.string().nullable(),
  check_result: Flag,
  result_new: Flag,
  asks_giver: Flag,
  waits: Flag,
  depth: z.int(),
  root: z.string().nullable(),
})
export type TaskRow = z.infer<typeof TaskRowSchema>

const LinkRowSchema = z.object({
  id: z.string(),
  n: z.int(),
  open: z.int(),
  status: z.enum(TASK_STATES),
  wanted: z.int().transform((value) => value === 1),
})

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
/** Whether a task runs whose run isn't stored yet. Asked at every event, so it reads no whole task. */
export const someUnlinked = (sqlite: DatabaseSync): boolean =>
  sqlite
    .prepare("SELECT 1 FROM score_tasks WHERE status = 'running' AND run_id IS NULL LIMIT 1")
    .get() !== undefined
export const runningTasks = (sqlite: DatabaseSync): TaskRow[] =>
  rowsWhere(sqlite, "status = 'running' ORDER BY n")

// A task that was done, or ended, stays so for the others when it is archived later: `completed_at` and `ended_at` keep that.
/** `rule`: as if the task waited by this one. */
export const parentsOf = (sqlite: DatabaseSync, id: string, rule: TaskWaitRule | null = null) =>
  z.array(LinkRowSchema).parse(
    sqlite
      .prepare(
        `SELECT t.id, t.n, t.status, t.wanted, iif(coalesce(?2, c.start_rule) = 'ended', t.ended_at, t.completed_at) IS NULL AS open
         FROM score_task_links l JOIN score_tasks t ON t.id = l.depends_on JOIN score_tasks c ON c.id = l.task_id
         WHERE l.task_id = ?1 ORDER BY t.n`,
      )
      .all(id, rule),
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
/** Something it waits for is still to come: a time, or the end of a task. */
export const isOpen = (sqlite: DatabaseSync, id: string) =>
  readTaskRow(sqlite, id)?.start_at != null ||
  parentsOf(sqlite, id).some((parent) => parent.open === 1)

/** How a task stands for one that waits for it. */
export const standing = ({
  status,
  wanted,
}: Pick<TaskRow, 'status' | 'wanted'>): TaskStart['after'][number]['state'] => {
  if (status === 'review') return 'look'
  if (status === 'blocked' || status === 'archived') return 'stuck'
  return wanted || !['todo', 'scheduled'].includes(status) ? 'open' : 'idle'
}

const startOf = (row: TaskRow, open: ReturnType<typeof parentsOf>): TaskStart => ({
  ...{ wanted: row.wanted, at: row.start_at, timezone: row.start_zone, by: row.start_by },
  ...{ rule: row.start_rule, late: row.late_at },
  after: open.map((parent) => ({ id: parent.id, key: `T-${parent.n}`, state: standing(parent) })),
})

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

/**
 * The chat where an agent made a task that waits for the person's Start (Home shows its own under the reply that gave it), and
 * what else that turn gave out. In a room it gave to a member nothing is kept but the message that it all goes back to.
 */
function askedIn(sqlite: DatabaseSync, row: TaskRow): { askedIn?: string; gift?: string } {
  const from = sqlite
    .prepare(
      'SELECT room_id AS room, message_id AS gift, job_id IS ? AS home FROM passed_tasks WHERE task_id = ?',
    )
    .get(mainAgent(sqlite)?.jobId ?? null, row.id)
  if (from === undefined)
    return row.root?.startsWith('message:') ? { gift: `${row.created_by} ${row.root}` } : {}
  return { gift: String(from['gift']), ...(from['home'] ? {} : { askedIn: String(from['room']) }) }
}

/** Whose one-to-one holds the words from outside that made it ask. Not a task's own work: there is no chat to begin anew. */
function markedChat(sqlite: DatabaseSync, id: string): string | undefined {
  const agent = sqlite
    .prepare(
      `SELECT p.agent_id AS id FROM passed_tasks p JOIN rooms r ON r.id = p.room_id AND r.role = 'direct' AND r.lead_agent_id = p.agent_id
         JOIN jobs j ON j.id = p.job_id AND coalesce(json_extract(j.source, '$.kind'), '') != 'task'
       WHERE p.task_id = ? AND EXISTS (SELECT 1 FROM outside_words WHERE kind = 'job' AND id = p.job_id)`,
    )
    .get(id)?.['id']
  return typeof agent === 'string' ? agent : undefined
}

/** The folders with such files that whoever gave it had read in, as long as any of them has some. */
const foldersOf = (sqlite: DatabaseSync, id: string): string[] =>
  sqlite
    .prepare(
      `SELECT f.folder FROM passed_tasks p JOIN outside_folders f ON f.job_id = p.job_id
       WHERE p.task_id = ? AND f.folder IN (SELECT folder FROM outside_files) ORDER BY f.folder`,
    )
    .all(id)
    .map((row) => String(row['folder']))

/** Tasks whose card names the folder. */
export const askingFor = (sqlite: DatabaseSync, folder: string): string[] =>
  sqlite
    .prepare(
      `SELECT t.id FROM score_tasks t JOIN passed_tasks p ON p.task_id = t.id JOIN outside_folders f ON f.job_id = p.job_id
       WHERE t.asks_start = 'outside' AND f.folder = ? ORDER BY t.n`,
    )
    .all(folder)
    .map((row) => String(row['id']))

function detailOf(sqlite: DatabaseSync, row: TaskRow, now: string): TaskDetail {
  const parents = parentsOf(sqlite, row.id)
  const open = parents.filter((parent) => parent.open === 1)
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
      open.map((parent) => `T-${parent.n}`),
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
    need: needOf(row, row.asks_start === 'outside' ? { folders: foldersOf(sqlite, row.id), newChatWith: markedChat(sqlite, row.id) } : {}), // prettier-ignore
    ...(row.asks_start === null ? {} : askedIn(sqlite, row)),
    resultNew: row.result_new,
    check: row.check_result,
    ...(row.waits ? { gaveOut: gaveOut(sqlite, row) } : {}),
    ...(['todo', 'ready', 'scheduled', 'blocked'].includes(row.status)
      ? { start: startOf(row, open) }
      : {}),
    ...(row.began === null ? {} : { began: row.began }),
    ...(readFirst(sqlite, row.id) ? { readFirst: true } : {}),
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
        (!filter.needsYou || taskNeedsPerson(task)) &&
        (!filter.column || task.column === filter.column),
    )
    .map(taskSummary)
}

/** Their pictures were stored by an older Score: they don't say how the task starts (decision 229), why it needs the person, or that it is read first. */
export const oldPictures = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare(
      `SELECT t.id FROM score_tasks t JOIN task_projections p ON p.id = t.id
       WHERE (t.status IN ('todo', 'ready', 'scheduled', 'blocked') AND json_extract(p.detail, '$.start') IS NULL)
         OR ((t.status IN ('review', 'blocked') OR t.asks_start IS NOT NULL) AND json_type(p.detail, '$.need') IS NULL)
         OR (t.status != 'archived' AND ${READ_FIRST} AND json_extract(p.detail, '$.readFirst') IS NULL)
       ORDER BY t.n`,
    )
    .all()
    .map((row) => String(row['id']))

/**
 * The task's picture for the pages. `redraw`: the task itself is as it was and only what is said about another one changed; its
 * revision stays, because one that went up means that somebody touched it (`hermes-copy/copied-work.ts`).
 */
export function project(
  sqlite: DatabaseSync,
  id: string,
  now: string,
  redraw = false,
): DomainEventDraft {
  if (!redraw) sqlite.prepare('UPDATE score_tasks SET revision = revision + 1 WHERE id = ?').run(id)
  const row = needTask(sqlite, id)
  const detail = detailOf(sqlite, row, now)
  if (!projectTask(sqlite, detail, row.revision, null))
    throw new Error(`The picture of ${id} is newer than its row`)
  return {
    type: 'task.upserted',
    data: taskSummary(taskWithApproval(sqlite, detail, Date.parse(now))),
  }
}
