import {
  AppChangeRequestSchema,
  AppNewTaskRequestSchema,
  AppSentSchema,
  AppTaskDetailSchema,
  AppTasksSchema,
  TaskCreateRequestSchema,
  type AppTask,
  type AppTaskDetail,
  type TaskColumn,
  type TaskDetail,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isScoreTask } from '../../domain/ownership.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { projectedTasks, readProjectedTask, taskWithApproval } from '../../domain/tasks.ts'
import { HttpError } from '../../errors.ts'
import { snapshot } from '../../hub/snapshot.ts'
import { asked, phoneIn, stillAllowed, type Part, type ShownElsewhere } from './context.ts'
import { Sends } from './sends.ts'
import { shownChat } from './shown-chats.ts'
import { messageView } from './views.ts'

// The board of the app (decision 232). Four columns, and only what the domain says today: when a task starts (decision 229) stands in
// `start`; what it needs of the person is joined in `taskView` and `CHANGES`.

const COLUMNS: Record<TaskColumn, AppTask['column']> = {
  ...{ planned: 'todo', working: 'doing', in_review: 'needs_you', needs_you: 'needs_you' },
  done: 'done',
}
const DONE_SHOWN = 50
/** In these states the person can say what should change, and with which move of the task. */
const CHANGES: Readonly<Record<string, 'request_changes' | 'restart'>> = {
  ...{ review: 'request_changes', done: 'restart' },
}
const changeOf = ({ id, hermesStatus, assignee }: TaskDetail) =>
  isScoreTask(id) && assignee !== null ? CHANGES[hermesStatus] : undefined

const taskView = (sqlite: DatabaseSync, task: TaskDetail): AppTask => ({
  ...{ id: task.id, key: task.key, title: task.title, column: COLUMNS[task.column] },
  ...{
    agentId: task.assignee,
    chatId: shownChat(sqlite, task.roomId),
    // A task that was put aside keeps its time, and doesn't start at it.
    note: task.hermesStatus === 'scheduled' ? 'Paused' : (task.badge?.label ?? null),
  },
  ...(task.start ? { start: task.start } : {}),
  changedAt: task.updatedAt,
})

/** The reply that ended the task's work. */
function resultOf(
  sqlite: DatabaseSync,
  task: TaskDetail,
  shown: Pick<ShownElsewhere, 'filesIn'>,
): AppTaskDetail['result'] {
  const run = task.runIds.at(-1)
  if (run === undefined || !changeOf(task)) return null
  const row = sqlite
    .prepare(
      `SELECT m.* FROM message_runs t JOIN messages m ON m.id = t.message_id
       WHERE t.run_id = ? AND m.deleted_at IS NULL AND m.streaming = 0 LIMIT 1`,
    )
    .get(run)
  return row === undefined ? null : messageView(messageFromRow(row), shown)
}
function readTask(sqlite: DatabaseSync, id: string, now: number): TaskDetail {
  const task = readProjectedTask(sqlite, id)
  if (!task || task.hermesStatus === 'archived')
    throw new HttpError(404, 'not_found', 'Couldn’t find that task.')
  return taskWithApproval(sqlite, task, now)
}

export const taskRoutes: Part = (app, deps) => {
  const { db, clock } = deps
  const sends = new Sends(db)
  const Params = z.object({ taskId: z.string().min(1).max(256) })

  app.get('/tasks', () => {
    const { asOfSeq, data } = snapshot(db, (sqlite) =>
      projectedTasks(sqlite, clock())
        .filter(({ hermesStatus }) => hermesStatus !== 'archived')
        .map((task) => taskView(sqlite, task))
        .sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
    )
    const done = data.filter(({ column }) => column === 'done').slice(0, DONE_SHOWN)
    const items = [...data.filter(({ column }) => column !== 'done'), ...done]
    return AppTasksSchema.parse({ asOfSeq, items })
  })
  app.get('/tasks/:taskId', (request) => {
    const { taskId } = asked(Params, request.params)
    return db.read((sqlite) => {
      const task = readTask(sqlite, taskId, clock())
      return AppTaskDetailSchema.parse({
        ...{ ...taskView(sqlite, task), text: task.body, history: task.activity.slice(0, 100) },
        ...{ doneAt: task.completedAt ?? null, result: resultOf(sqlite, task, deps) },
        canChange: changeOf(task) !== undefined,
      })
    })
  })
  app.post('/tasks', async (request) => {
    const { key, ...body } = asked(AppNewTaskRequestSchema, request.body)
    const phoneId = phoneIn(request).id
    const still = stillAllowed(request)
    const sent = await sends.once({ phoneId, key, body }, async (id, keep) => {
      // The phone may still show an agent that is gone.
      if (body.agentId && !(await deps.agents()).some(({ id }) => id === body.agentId))
        throw new HttpError(400, 'bad_request', 'That agent isn’t there any more. Pick another.')
      const wants = asked(TaskCreateRequestSchema, {
        title: body.title,
        ...(body.text ? { body: body.text } : {}),
        ...(body.agentId ? { assignee: body.agentId } : {}),
        ...(body.after?.length ? { dependsOn: body.after } : {}),
        ...(body.start === 'now' ? { start: 'now' } : {}),
        ...(body.when ? { when: body.when } : {}),
      })
      // The task keeps the key too, so a crash before the next line makes no second one.
      const { created, startFailed } = await deps.newTask(wants, `phone:${id}`, still)
      const now = new Date(clock()).toISOString()
      db.tx((sqlite) => {
        still(sqlite)
        keep(sqlite, created.id, now)
      })
      return { id: created.id, ...(startFailed ? { notStarted: true as const } : {}) }
    })
    return AppSentSchema.parse(sent)
  })
  app.post('/tasks/:taskId/change', async (request, reply) => {
    const { taskId } = asked(Params, request.params)
    const { text, seen } = asked(AppChangeRequestSchema, request.body)
    const action = changeOf(db.read((sqlite) => readTask(sqlite, taskId, clock())))
    if (!action)
      throw new HttpError(409, 'conflict', 'This task can’t take a change now. Open it in Score.')
    await deps.changeTask({ taskId, action, text, seen }, stillAllowed(request))
    return reply.code(204).send()
  })
}
