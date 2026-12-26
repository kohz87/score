// Tasks, Score's own and the old ones Hermes keeps (RT.R5-6: the port knows whose an id is). 3.27.0 (DECISIONS 162):
// the Tasks page creates and edits them again (POST, PATCH) and moves or archives them through the actions route.
import { randomUUID } from 'node:crypto'
import { closeKanbanDenialIds, openKanbanDenialIds } from '../domain/kanban-denials.ts'
import type { Ingest } from '../hub/ingest.ts'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  TaskColumnSchema,
  TaskCreateRequestSchema,
  TaskPatchRequestSchema,
  TaskSettingsSchema,
  type TaskColumn,
  type TaskOpening,
  type TaskSummary,
} from '@score/contract'
import {
  projectedTasks,
  readProjectedTask,
  taskWithApproval,
  taskSummary,
} from '../domain/tasks.ts'
import { checksByDefault, setChecksByDefault } from '../domain/score-tasks/check-default.ts'
import { STRANGERS_SAID } from '../domain/connector-sign-in/strangers.ts'
import { quoted } from '../domain/score-tasks/opening.ts'
import { readTaskRow } from '../domain/score-tasks/rows.ts'
import { hasBegun } from '../domain/score-tasks/start.ts'
import { openingToRead } from '../domain/score-tasks/waiting.ts'
import { hasTaskTools } from '../runtimes/score/tools/own-tools.ts'
import { isScoreTask } from '../domain/ownership.ts'
import { withRunLinks } from '../domain/legacy-links.ts'
import { snapshot } from '../hub/snapshot.ts'
import type { ScoreDb } from '../db/index.ts'
import { requestIdempotency } from './idempotency.ts'
import { humanGuard } from '../auth/human.ts'
import { HttpError } from '../errors.ts'
import { assertAgentAdmits } from '../domain/agent-lifecycle.ts'
import { bothParts, engineCan } from '../engines/own-work.ts'
import type { EnginePort } from '../engines/registry.ts'
import { TaskActionRequestSchema, matchesTask } from '../hermes/index.ts'

/** Of a task (`TaskCreateRequestSchema`). */
const BODY_MAX = 32_000

const BodySchema = z.object({
  action: z.string().min(1).max(64),
  text: z
    .string()
    .max(2000)
    .refine((value) => !value.includes('\0'))
    .optional(),
  from: TaskColumnSchema.optional(),
  seen: z.iso.datetime().optional(),
})
/** A task of the person's, from the page or from a phone. The same key gives the task that exists. */
export async function newTask(
  port: EnginePort,
  db: ScoreDb | undefined,
  /** `shared`: words of another app, from a phone. Its agent gets them marked, and only the person's Start begins it. */
  req: z.infer<typeof TaskCreateRequestSchema> & { shared?: string },
  key: string,
  /** Whether they may still do it, asked in each transaction that writes; the web's guard has asked already. */
  ...still: [] | [(sqlite: DatabaseSync) => void]
) {
  if (db && req.assignee) assertAgentAdmits(db.sqlite, req.assignee)
  if (db && req.roomId) {
    const room = db.read((sqlite) =>
      sqlite.prepare('SELECT id FROM rooms WHERE id = ?').get(req.roomId!),
    )
    if (!room)
      throw new HttpError(400, 'bad_request', 'That chat doesn’t exist any more. Pick another.')
  }
  const { start, when, shared, ...fields } = req
  const others = shared === undefined ? '' : `${STRANGERS_SAID}\n\n${quoted(shared, Infinity)}`
  const body = [fields.body?.trim() ? fields.body : '', others].filter(Boolean).join('\n\n')
  if (others && body.length > BODY_MAX)
    throw new HttpError(400, 'bad_request', 'That is too much text for a task. Send it to a chat.')
  // `now` and `myself` are what `start` says; only a wait is stored with the task.
  const wait = when?.kind === 'wait' ? { when } : {}
  const outside = others ? { body, asksStart: 'outside' as const } : {}
  let created = await port.createTask({ ...fields, ...wait, ...outside }, key, {}, ...still) // prettier-ignore
  // The task exists now: a failed start leaves it Planned (with its Start button) and the answer is still 201, so a
  // retry never makes a second task. A retry may find that it was started, or done, since the first time.
  let startFailed = false
  if ((start === 'now' || when?.kind === 'now') && created.column === 'planned') {
    try {
      const start = TaskActionRequestSchema.parse({
        ...{ taskId: created.id, action: 'start' },
        // The person has just written it, and named what it goes on after.
        seen: created.updatedAt,
      })
      await (still.length ? port.taskAction(start, undefined, ...still) : port.taskAction(start))
      created = await port.getTask(created.id)
    } catch {
      startFailed = true
    }
  }
  return { created, startFailed }
}
/** What its agent will be told, for whoever is about to start it. */
export function openingFor(sqlite: DatabaseSync, taskId: string): { opening?: TaskOpening } {
  const row = readTaskRow(sqlite, taskId)
  if (!row || hasBegun(row)) return {}
  const tools = row.assignee !== null && hasTaskTools(sqlite, row.assignee)
  return { opening: openingToRead(sqlite, row, tools) }
}

export function registerTaskRoutes(
  app: FastifyInstance,
  port: EnginePort,
  ingest?: Pick<Ingest, 'submit'>,
  db?: ScoreDb,
  clock = Date.now,
): void {
  // Details repeat checklist text and include activity, so their receipts need more room than actions.
  const receipts = requestIdempotency(db, clock, 512 * 1024)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  // 3.27.0 review: the task keeps the key of its create, so a retry after a server error or a crash may run again instead
  // of replaying the failure for a day.
  const createReceipts = requestIdempotency(db, clock, 512 * 1024, { rerunUncertain: true })
  const creates = {
    preHandler: [humanGuard(app.pairing), createReceipts.preHandler],
    onSend: createReceipts.onSend,
  }
  const ParamsSchema = z.object({ taskId: z.string().min(1).max(256) })
  app.get('/api/tasks', async (request) => {
    const query = z
      .object({
        room: z.string().optional(),
        agent: z.string().optional(),
        needsYou: z.enum(['true', 'false']).optional(),
        column: TaskColumnSchema.optional(),
      })
      .strict()
      .parse(request.query)
    const filter = {
      ...(query.room ? { room: query.room } : {}),
      ...(query.agent ? { agent: query.agent } : {}),
      ...(query.needsYou ? { needsYou: query.needsYou === 'true' } : {}),
      ...(query.column ? { column: query.column } : {}),
    }
    // Nobody is asked about an agent whose engine has no tasks; those it had before are among the projections.
    const asked =
      query.agent === undefined || engineCan(port.engines.engineOf(query.agent), 'tasks')
    const { items, unreadable } = asked
      ? await bothParts(port.listTasks(filter))
      : { items: [], unreadable: false }
    const read = db
      ? snapshot(db, (sqlite) =>
          projectedTasks(sqlite, clock())
            // What Hermes said last may be long out of date: it is left out and said to be missing.
            .filter((task) => matchesTask(task, filter) && (!unreadable || isScoreTask(task.id)))
            .map(taskSummary),
        )
      : { asOfSeq: 0, data: items }
    const columns: Record<TaskColumn, TaskSummary[]> = {
      planned: [],
      working: [],
      in_review: [],
      needs_you: [],
      done: [],
    }
    for (const task of read.data) columns[task.column].push(task)
    return { asOfSeq: read.asOfSeq, columns, ...(unreadable ? { unreadable } : {}) }
  })
  if (db) {
    const settings = () => ({ check: db.read(checksByDefault) })
    app.get('/api/settings/tasks', async () => settings())
    app.put('/api/settings/tasks', { preHandler: [humanGuard(app.pairing)] }, async (request) => {
      const { check } = TaskSettingsSchema.parse(request.body)
      db.tx((sqlite) => setChecksByDefault(sqlite, check))
      return settings()
    })
  }
  app.get('/api/tasks/:taskId', async (request) => {
    const { taskId } = ParamsSchema.parse(request.params)
    const task = await port.getTask(taskId)
    return db
      ? db.read((sqlite) => {
          const detail = taskWithApproval(
            sqlite,
            readProjectedTask(sqlite, taskId) ?? task,
            clock(),
          )
          const brief = sqlite
            .prepare(
              'SELECT brief_id FROM brief_tasks WHERE task_id = ? ORDER BY linked_at DESC, rowid DESC LIMIT 1',
            )
            .get(taskId) as { brief_id: string } | undefined
          const linked = withRunLinks(sqlite, detail)
          return {
            ...linked,
            ...(brief ? { briefId: brief.brief_id } : {}),
            ...openingFor(sqlite, taskId),
          }
        })
      : task
  })
  // Creating a task: the idempotency key is stored with it, so a retried create never makes a second task.
  app.post('/api/tasks', creates, async (request, reply) => {
    const req = TaskCreateRequestSchema.parse(request.body)
    const key = z
      .string()
      .regex(/^[\x21-\x7e]{1,256}$/)
      .parse(request.headers['idempotency-key'] ?? randomUUID())
    const { created, startFailed } = await newTask(port, db, req, key)
    const body = db ? db.read((sqlite) => withRunLinks(sqlite, created)) : created
    return reply.code(201).send(startFailed ? { ...body, startFailed: true } : body)
  })
  app.patch('/api/tasks/:taskId', mutation, async (request) => {
    const { taskId } = ParamsSchema.parse(request.params)
    const req = TaskPatchRequestSchema.parse(request.body)
    if (db && req.assignee) assertAgentAdmits(db.sqlite, req.assignee)
    const patched = await port.patchTask(taskId, req, {})
    return db ? db.read((sqlite) => withRunLinks(sqlite, patched)) : patched
  })
  app.post('/api/tasks/:taskId/actions', mutation, async (request) => {
    const { taskId } = ParamsSchema.parse(request.params)
    const body = BodySchema.parse(request.body)
    if (
      !TaskActionRequestSchema.safeParse({ ...body, taskId }).success &&
      body.action !== 'comment'
    )
      throw new HttpError(501, 'not_implemented', 'That task action isn’t available yet.')
    if (body.action === 'comment' && !body.text?.trim())
      throw new HttpError(400, 'bad_request', 'Write something to comment.')
    const oldIds = body.action === 'unblock' && db ? openKanbanDenialIds(db.sqlite, taskId) : []
    const result = await port.taskAction(
      TaskActionRequestSchema.parse({
        taskId,
        action: body.action,
        ...(body.text !== undefined ? { text: body.text } : {}),
        ...(body.from !== undefined ? { from: body.from } : {}),
        ...(body.seen !== undefined ? { seen: body.seen } : {}),
      }),
      {},
    )
    if (body.action === 'unblock' && ingest && oldIds.length)
      await ingest.submit({
        source: 'task-actions',
        identity: randomUUID(),
        apply: ({ sqlite, now }) => closeKanbanDenialIds(sqlite, oldIds, now),
      })
    return { taskId, action: body.action, ...result }
  })
}
