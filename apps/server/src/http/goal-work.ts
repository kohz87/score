import { GoalPlaceResponseSchema, GoalWorkResponseSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { goalRow, newestOrders } from '../domain/goals/store.ts'
import type { GoalPlace } from '../domain/goals/work/place.ts'
import { goalWork } from '../domain/goals/work/work-view.ts'
import { HttpError } from '../errors.ts'
import { snapshot } from '../hub/snapshot.ts'

const ParamsSchema = z.object({ id: z.string().min(1) })

/** What works on a goal, and where it would (decision 241). Nothing here changes anything. */
export function registerGoalWorkRoutes(
  app: FastifyInstance,
  { db, place }: { db: ScoreDb; place: GoalPlace | undefined },
): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  app.get('/api/goals/:id/work', (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const { asOfSeq, data } = snapshot(db, (sqlite) => goalWork(sqlite, id))
    return GoalWorkResponseSchema.parse({ asOfSeq, work: data })
  })
  // It asks Git in the project's folder, so not everybody who reads may start it.
  app.get('/api/goals/:id/place', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const chat = db.read((sqlite) => {
      const goal = goalRow(sqlite, id)
      return { jobId: goal.job_id, agentId: newestOrders(sqlite, id).orders.starts }
    })
    const nothing = { notes: [], leftOut: [], leftOutMore: false }
    if (!place) return GoalPlaceResponseSchema.parse(nothing)
    const look = await place.look(chat).catch((error: unknown) => {
      if (error instanceof HttpError) return { ...nothing, notes: [error.message] }
      throw error
    })
    return GoalPlaceResponseSchema.parse(look)
  })
}
