import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import type { HermesTask } from '../../domain/hermes-copy/types.ts'
import { cleanItem, isSet, refused, type ReadBudget } from './copy-safe.ts'
import { readLatestReviewEvent, readTaskComments } from './kanban.ts'
import { hermesPaths } from './paths.ts'
import { closeReadOnly, openReadOnly, parseJson, readBatch } from './sqlite.ts'

/** The board that Score shows, by Hermes' name for it. */
const BOARD = 'default'
const DONE_FOR_SEC = 30 * 24 * 60 * 60

/** Carried over, or bookkeeping of work that runs. Any other column that is set is named: a new one of Hermes too. */
const KNOWN = new Set([
  ...['id', 'title', 'body', 'assignee', 'status', 'created_at', 'completed_at', 'result'],
  ...['created_by', 'started_at', 'claim_lock', 'claim_expires', 'worker_pid', 'session_id'],
  ...['worker_started_at', 'last_heartbeat_at', 'current_run_id', 'idempotency_key'],
  ...['consecutive_failures', 'last_failure_error', 'block_kind', 'block_recurrences'],
])
const RowSchema = z.looseObject({
  id: z.string().min(1),
  title: z.string(),
  body: z.string().nullable(),
  assignee: z.string().nullable(),
  status: z.string(),
  created_at: z.int(),
  completed_at: z.int().nullable(),
  result: z.string().nullable(),
})
type Row = z.infer<typeof RowSchema>
const ParentSchema = z.object({ id: z.string(), title: z.string().nullable() })
const EventSchema = z.object({ payload: z.string().nullable() })
const ReasonSchema = z.object({
  text: z.string().optional(),
  reason: z.string().optional(),
  summary: z.string().optional(),
})

const time = (seconds: number) => new Date(seconds * 1000).toISOString()
function reasonOf(payload: unknown): string | null {
  const { text, reason, summary } = ReasonSchema.safeParse(payload).data ?? {}
  return text?.trim() || reason?.trim() || summary?.trim() || null
}

function statOf(path: string): fs.Stats | null {
  const stat = fs.lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isFile()) throw refused('Its board is a link or no regular file.')
  return stat ?? null
}
/** The database and its log: equal before and after means that nothing was written in between. */
const stateOf = (path: string) =>
  [path, `${path}-wal`].map((one) => {
    const stat = statOf(one)
    return stat && `${stat.ino}:${stat.size}:${stat.mtimeMs}`
  })

/**
 * Even a read-only connection makes the files `-wal` and `-shm` beside a database that has none and leaves them there. So a board
 * at rest is opened as one that can't change, which makes nothing. One in use has both already.
 */
function openBoard(path: string): DatabaseSync {
  if (statOf(`${path}-wal`)?.size) {
    if (!statOf(`${path}-shm`))
      throw refused('Its board wasn’t closed properly. Start Hermes once, then try again.')
    return openReadOnly(path)
  }
  const url = pathToFileURL(path)
  url.searchParams.set('immutable', '1')
  return new DatabaseSync(url, { readOnly: true })
}

function checked<T>(batch: { rows: T[]; malformed: number }): T[] {
  if (batch.malformed) throw refused('Its board has an entry that Score can’t read.')
  return batch.rows
}

function noteOf(db: DatabaseSync, row: Row): string | null {
  const result = row.result?.trim() || null
  const said = (events: { payload: unknown }[]) => reasonOf(events[0]?.payload)
  const review = () => said(checked(readLatestReviewEvent(db, row.id)))
  if (row.status === 'done') return result ?? review()
  if (row.status !== 'blocked') return review() ?? result
  const blocked = checked(
    readBatch(
      db,
      'task_events',
      EventSchema,
      "WHERE task_id = ? AND kind = 'blocked' ORDER BY id DESC LIMIT 1",
      [row.id],
    ),
  )
  return said(blocked.map(({ payload }) => ({ payload: parseJson(payload).value }))) ?? result
}

function copiedTask(db: DatabaseSync, row: Row, budget: ReadBudget): HermesTask {
  const note = noteOf(db, row)
  const left = Object.keys(row).filter(
    (name) =>
      !KNOWN.has(name) &&
      isSet(row[name]) &&
      !(name === 'workspace_kind' && row[name] === 'scratch'),
  )
  if (row.result?.trim() && row.result.trim() !== note) left.push('result')
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
  // Older boards have none.
  if (
    table.get('task_attachments') &&
    db.prepare('SELECT 1 FROM task_attachments WHERE task_id = ? LIMIT 1').get(row.id)
  )
    left.push('attachments')
  const parents = z.array(ParentSchema).parse(
    db
      .prepare(
        `SELECT l.parent_id AS id, t.title FROM task_links l LEFT JOIN tasks t ON t.id = l.parent_id
         WHERE l.child_id = ? ORDER BY l.parent_id`,
      )
      .all(row.id),
  )
  const task: HermesTask = {
    board: BOARD,
    id: row.id,
    title: row.title,
    body: row.body ?? '',
    status: row.status,
    assignee: row.assignee || null,
    note,
    createdAt: time(row.created_at),
    completedAt: row.status === 'done' && row.completed_at !== null ? time(row.completed_at) : null,
    // What the person wrote through Score carries its name there, as on the Tasks page.
    comments: checked(readTaskComments(db, { taskIds: [row.id] })).map((comment) => ({
      author: comment.author === 'score' ? 'you' : comment.author,
      at: time(comment.created_at),
      text: comment.body,
    })),
    // A task that is gone from the board has no title any more.
    waitsFor: parents.map(({ id, title }) => ({ board: BOARD, id, title: title ?? id })),
    left,
  }
  budget.spend(Buffer.byteLength(JSON.stringify(task)))
  return cleanItem(task)
}

/** The agent's tasks and nobody's: open ones, and those done in the last 30 days. */
export function readCopyTasks(
  hermesHome: string,
  profile: string,
  budget: ReadBudget,
): HermesTask[] {
  const path = hermesPaths(hermesHome).kanbanDb
  if (!statOf(path)) return []
  const before = stateOf(path)
  const db = openBoard(path)
  let tasks: HermesTask[]
  try {
    // One moment for all tables.
    db.exec('BEGIN')
    const rows = db
      .prepare(
        `SELECT * FROM tasks WHERE (assignee = ? OR assignee IS NULL OR assignee = '') AND status != 'archived'
         AND NOT (status = 'done' AND completed_at IS NOT NULL AND completed_at < ?) ORDER BY rowid`,
      )
      .iterate(profile, Math.floor(Date.now() / 1000) - DONE_FOR_SEC)
    tasks = []
    for (const row of rows) {
      const parsed = RowSchema.safeParse(row)
      if (!parsed.success) throw refused('Its board has an entry that Score can’t read.')
      tasks.push(copiedTask(db, parsed.data, budget))
    }
  } finally {
    closeReadOnly(db)
  }
  if (JSON.stringify(stateOf(path)) !== JSON.stringify(before))
    throw refused('Its board changed while it was read. Try again.')
  return tasks
}
