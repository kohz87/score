import {
  TaskDetailSchema,
  TaskSummarySchema,
  type TaskDetail,
  type TaskSummary,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { ApprovalRowSchema, approvalView } from './approval-store.ts'
import type { DeriveEvents, DomainEventDraft } from '../hub/ingest.ts'
import { hiddenHermesWork } from './hermes-copy/copy-notes.ts'
import { isScoreTask, stampHistoryId } from './ownership.ts'

const RowSchema = z.object({
  detail: z.string(),
  revision: z.int(),
  incarnation: z.string().nullable(),
})

export function projectTask(
  sqlite: DatabaseSync,
  input: TaskDetail,
  revision = 0,
  incarnation: string | null = null,
): boolean {
  if (!sqlite.isTransaction) throw new Error('Task projections require a transaction')
  const task = TaskDetailSchema.parse(input)
  // A board can't change the picture of a task Score keeps, whatever ids it holds.
  if (incarnation !== null && isScoreTask(task.id)) return false
  const value = sqlite
    .prepare('SELECT detail, revision, incarnation FROM task_projections WHERE id = ?')
    .get(task.id)
  if (value) {
    const row = RowSchema.parse(value)
    if (row.incarnation === incarnation && row.revision > revision) return false
  }
  sqlite
    .prepare(
      `INSERT INTO task_projections (id, detail, revision, incarnation, history_id) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET detail = excluded.detail, revision = excluded.revision, incarnation = excluded.incarnation,
      history_id = COALESCE(excluded.history_id, task_projections.history_id)`,
    )
    .run(task.id, JSON.stringify(task), revision, incarnation, stampHistoryId(sqlite, task.id))
  return true
}

export function summaryDetail(summary: TaskSummary): TaskDetail {
  return {
    ...summary,
    body: '',
    createdBy: 'lead',
    steps: [],
    activity: [],
    pendingApproval: null,
    dependsOn: [],
    blocks: [],
    runIds: [],
  }
}

export function readProjectedTask(sqlite: DatabaseSync, id: string): TaskDetail | undefined {
  const row = sqlite
    .prepare('SELECT detail, revision, incarnation FROM task_projections WHERE id = ?')
    .get(id)
  return row ? TaskDetailSchema.parse(JSON.parse(RowSchema.parse(row).detail)) : undefined
}

function pendingApprovalViews(sqlite: DatabaseSync, now: number) {
  return sqlite
    .prepare(
      `SELECT * FROM approvals WHERE visible = 1 AND phase = 'human_pending' AND status = 'pending'
    AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at, id`,
    )
    .all(new Date(now).toISOString())
    .map((row) => approvalView(sqlite, ApprovalRowSchema.parse(row), { now }))
}

function withApproval(task: TaskDetail, views: ReturnType<typeof pendingApprovalViews>) {
  const approval =
    views.find((view) => view.refs.some((ref) => ref.kind === 'task' && ref.taskId === task.id)) ??
    null
  return approval
    ? { ...task, column: 'needs_you' as const, progress: null, pendingApproval: approval }
    : { ...task, pendingApproval: null }
}

export function taskWithApproval(
  sqlite: DatabaseSync,
  task: TaskDetail,
  now = Date.now(),
): TaskDetail {
  return withApproval(task, pendingApprovalViews(sqlite, now))
}

/** All tasks but Hermes' originals whose copy stands in Score (RT.R7), or only those named. */
export function projectedTasks(
  sqlite: DatabaseSync,
  now = Date.now(),
  ids?: string[],
): TaskDetail[] {
  // Pending approvals are the same for every task; build their views once, not once per task.
  const views = pendingApprovalViews(sqlite, now)
  const hidden = ids ? null : hiddenHermesWork(sqlite).tasks
  return sqlite
    .prepare(
      `SELECT detail, revision, incarnation FROM task_projections
       ${ids ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''} ORDER BY id`,
    )
    .all(...(ids ? [JSON.stringify(ids)] : []))
    .map((row) => TaskDetailSchema.parse(JSON.parse(RowSchema.parse(row).detail)))
    .filter(({ id }) => !hidden?.has(id))
    .map((task) => withApproval(task, views))
}

export function taskSummary(task: TaskDetail): TaskSummary {
  return TaskSummarySchema.parse(task)
}

/** What open boards hear of a change in Hermes: nothing for a task that isn't listed, because its copy stands there. */
export const hermesTaskUpdate = (sqlite: DatabaseSync, task: TaskDetail): DomainEventDraft[] =>
  hiddenHermesWork(sqlite).tasks.has(task.id)
    ? []
    : [{ type: 'task.upserted', data: taskSummary(taskWithApproval(sqlite, task)) }]

/** For an open board: this task is off it. */
export const offTheBoard = (task: TaskDetail): DomainEventDraft => ({
  type: 'task.upserted',
  data: taskSummary({
    ...task,
    ...{ hermesStatus: 'archived', column: 'done', badge: null, progress: null },
  }),
})

export function approvalTaskUpdates(
  sqlite: DatabaseSync,
  drafts: DomainEventDraft[],
  now: number,
): DomainEventDraft[] {
  const ids = new Set(
    drafts.flatMap((draft) =>
      draft.type === 'approval.requested' || draft.type === 'approval.updated'
        ? draft.data.refs.flatMap((ref) => (ref.kind === 'task' ? [ref.taskId] : []))
        : [],
    ),
  )
  if (ids.size === 0) return []
  const hidden = hiddenHermesWork(sqlite).tasks
  return [...ids].flatMap((id) => {
    const task = readProjectedTask(sqlite, id)
    return task && !hidden.has(id)
      ? [{ type: 'task.upserted' as const, data: taskSummary(taskWithApproval(sqlite, task, now)) }]
      : []
  })
}

// Ingest hook (createIngest deriveEvents): live approval changes refresh their task cards atomically; the fake
// script schedules its own task cards.
export const deriveTaskEvents: DeriveEvents = (sqlite, drafts, { source, now }) =>
  source === 'fake' ? [] : approvalTaskUpdates(sqlite, drafts, Date.parse(now))
