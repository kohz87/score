import { ChatRunningResponseSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { defaultJobId } from '../domain/job-sessions.ts'
import { HttpError } from '../errors.ts'
import { snapshot } from '../hub/snapshot.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import type { TaskStop } from '../runtimes/coding/long-work/host.ts'

const Id = z.string().min(1).max(200)
const QuerySchema = z.object({
  ...{ roomId: Id, jobId: Id.optional() },
  /** Also what ended earlier. */
  over: z.literal('1').optional(),
})
const TaskSchema = z.object({ runId: Id, taskId: Id })
const NOT_STOPPED: Record<Exclude<TaskStop, 'stopped'>, string> = {
  gone: 'It has ended already, or can’t be stopped alone.',
  refused: 'The program didn’t stop it. Stop the whole turn to end it.',
  silent: 'The program didn’t answer. If it still runs, stop the whole turn to end it.',
}

/** What runs beside the turns of a chat (decision 246). */
export function registerRunningRoutes(
  app: FastifyInstance,
  { db, coding }: { db: ScoreDb; coding: CodingRuntime },
): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  app.get('/api/coding-agents/at-work', (request) => {
    const { roomId, jobId, over } = QuerySchema.parse(request.query)
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const job = jobId ?? defaultJobId(sqlite, roomId)
      const here = sqlite.prepare('SELECT 1 FROM jobs WHERE id = ? AND room_id = ?')
      if (job === null || !here.get(job, roomId))
        throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
      return coding.runningIn(sqlite, job, over === '1')
    })
    return ChatRunningResponseSchema.parse({ asOfSeq, running: data })
  })
  app.post('/api/coding-agents/runs/:runId/tasks/:taskId/stop', guard, async (request, reply) => {
    const { runId, taskId } = TaskSchema.parse(request.params)
    const said = await coding.stopTask(runId, taskId)
    if (said !== 'stopped') throw new HttpError(409, 'conflict', NOT_STOPPED[said])
    return reply.code(204).send()
  })
  app.post('/api/coding-agents/runs/:runId/tasks/:taskId/seen', guard, async (request, reply) => {
    const { runId, taskId } = TaskSchema.parse(request.params)
    await coding.outputSeen(runId, taskId)
    return reply.code(204).send()
  })
}
