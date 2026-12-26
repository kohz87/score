import {
  AppChangeRequestSchema,
  AppNewTaskRequestSchema,
  AppSentSchema,
  AppTaskDetailSchema,
  AppTasksSchema,
  NEED_BUTTONS,
  NOTHING_WRITTEN,
  TaskCreateRequestSchema,
  type AppTaskDetail,
  type TaskDetail,
  type TaskNeedKind,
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
import { startCard } from './start-card.ts'
import { taskView } from './task-view.ts'
import { messageView } from './views.ts'

// The board of the app (decision 232), and what the person does there. Where a task stands and what it needs is in `task-view.ts`.

const DONE_SHOWN = 50
/** Its agent's work is over, well or not: what it wrote last is the result. */
const ENDED: ReadonlySet<TaskNeedKind> = new Set(['question', 'partly', 'couldnt', 'failed', 'unclear', 'check']) // prettier-ignore
const isDone = ({ hermesStatus }: TaskDetail) => hermesStatus === 'done'
/** The person can say what should change, as on the page. */
const canChange = (task: TaskDetail) =>
  isScoreTask(task.id) &&
  task.assignee !== null &&
  (isDone(task) || Boolean(task.need && NEED_BUTTONS[task.need.kind].includes('request_changes')))

/** The reply that ended the task's work. */
function resultOf(
  sqlite: DatabaseSync,
  task: TaskDetail,
  shown: Pick<ShownElsewhere, 'filesIn'>,
): AppTaskDetail['result'] {
  const run = task.runIds.at(-1)
  if (run === undefined || !(isDone(task) || (task.need && ENDED.has(task.need.kind)))) return null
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
    const approves = phoneIn(request).approvalKey !== null
    return db.read((sqlite) => {
      const task = readTask(sqlite, taskId, clock())
      const [view, result] = [taskView(sqlite, task), resultOf(sqlite, task, deps)]
      return AppTaskDetailSchema.parse({
        ...{ ...view, text: task.body, history: task.activity.slice(0, 100) },
        said: isDone(task) ? task.note?.trim() || (result ? null : NOTHING_WRITTEN) : view.said,
        ...{ doneAt: task.completedAt ?? null, result },
        canChange: canChange(task),
        starting: startCard(sqlite, task, approves, deps),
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
    if (!canChange(db.read((sqlite) => readTask(sqlite, taskId, clock()))))
      throw new HttpError(409, 'conflict', 'This task can’t take a change now. Open it in Score.')
    await deps.actOnTask({ taskId, action: 'request_changes', text, seen }, stillAllowed(request))
    return reply.code(204).send()
  })
}
