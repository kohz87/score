import { randomUUID } from 'node:crypto'
import {
  CodeAskSchema,
  GoalMergeSeenSchema,
  GoalPlaceResponseSchema,
  GoalWorkResponseSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { endGoal } from '../domain/goals/acts.ts'
import type { GoalServices } from '../domain/goals/seam.ts'
import { goalEvent, goalRow, newestOrders } from '../domain/goals/store.ts'
import { HoldsBrought, type GoalPlace } from '../domain/goals/work/place.ts'
import { noteHolds, noteMerged, workOfGoal } from '../domain/goals/work/store.ts'
import { goalWork } from '../domain/goals/work/work-view.ts'
import { createApiPriceOf } from '../domain/prices/api-price.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'
import { withKeyedLock } from '../keyed-lock.ts'

const ParamsSchema = z.object({ id: z.string().min(1) })

/** What works on a goal, where it would (decision 241), and the way of its work to the person (decision 243). */
export function registerGoalWorkRoutes(
  app: FastifyInstance,
  {
    db,
    ingest,
    place,
    services,
  }: {
    db: ScoreDb
    ingest: Pick<Ingest, 'submit'>
    place: GoalPlace | undefined
    services: Pick<GoalServices, 'runner'>
  },
): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  app.get('/api/goals/:id/work', (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const { asOfSeq, data } = snapshot(db, (sqlite) => goalWork(sqlite, id, createApiPriceOf(db)))
    return GoalWorkResponseSchema.parse({ asOfSeq, work: data })
  })
  // It asks Git in the project's folder, so not everybody who reads may start it.
  app.get('/api/goals/:id/place', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const chat = db.read((sqlite) => {
      const goal = goalRow(sqlite, id)
      return { jobId: goal.job_id, agentId: newestOrders(sqlite, id).orders.starts }
    })
    const nothing = { notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [] }
    if (!place) return GoalPlaceResponseSchema.parse(nothing)
    const look = await place.look(chat).catch((error: unknown) => {
      if (error instanceof HttpError) return { ...nothing, notes: [error.message] }
      throw error
    })
    return GoalPlaceResponseSchema.parse(look)
  })

  /** Of a goal that is over, once its last commit is made. */
  const workOver = (id: string) => {
    const { goal, work } = db.read((sqlite) => ({
      goal: goalRow(sqlite, id),
      work: workOfGoal(sqlite, id),
    }))
    const { root = null, branch = null } = work ?? {}
    if (goal.state !== 'ended' || work?.closed !== 1)
      throw new HttpError(409, 'conflict', 'This goal is still at work. Wait for its end first.')
    if (!place?.home || root === null || branch === null)
      throw new HttpError(409, 'conflict', 'This goal had no copy, so there is nothing to merge.')
    return {
      home: place.home,
      at: { root, branch, base: work.base },
      merged: work.merged_into,
    }
  }
  const write = (id: string, apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]) =>
    ingest.submit({
      ...{ source: 'goals', identity: randomUUID() },
      apply: ({ sqlite, now }) => [...apply(sqlite, now), goalEvent(goalRow(sqlite, id))],
    })
  /** An agent's commit may have come after the last look: then the card offers "Start clean" as well. */
  const toldOf = async <T>(id: string, work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (error) {
      if (error instanceof HoldsBrought)
        await write(id, (sqlite) => {
          noteHolds(sqlite, id, true)
          return []
        })
      throw error
    }
  }
  const answer = (id: string) => {
    const { asOfSeq, data } = snapshot(db, (sqlite) => goalWork(sqlite, id, createApiPriceOf(db)))
    return GoalWorkResponseSchema.parse({ asOfSeq, work: data })
  }
  app.get('/api/goals/:id/merge', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const { home, at } = workOver(id)
    return GoalMergeSeenSchema.parse(await toldOf(id, home.look(at)))
  })
  app.post('/api/goals/:id/merge', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const seen = GoalMergeSeenSchema.parse(request.body)
    return withKeyedLock(`goal-home:${id}`, async () => {
      const { home, at, merged } = workOver(id)
      // The same press again, when its answer got lost. The person may have undone the merge since.
      if (merged === seen.into && (await toldOf(id, home.has(at, seen.into, seen.tip))))
        return answer(id)
      await toldOf(id, home.merge(at, seen))
      await write(id, (sqlite) => {
        noteMerged(sqlite, id, seen.into)
        return []
      })
      return answer(id)
    })
  })
  app.post('/api/goals/:id/push', guard, async (request, reply) => {
    const { id } = ParamsSchema.parse(request.params)
    const ask = await withKeyedLock(`goal-home:${id}`, () => {
      const { home, at, merged } = workOver(id)
      return toldOf(id, home.push(at, merged))
    })
    return reply.code(201).send(CodeAskSchema.parse(ask))
  })
  // The next goal of the chat begins in a new copy, so it can't take over what this one's commits hold. A paused goal ends with it.
  app.post('/api/goals/:id/start-clean', guard, (request) => {
    const { id } = ParamsSchema.parse(request.params)
    return withKeyedLock(`goal-home:${id}`, async () => {
      const { state, work } = db.read((sqlite) => ({
        state: goalRow(sqlite, id).state,
        work: workOfGoal(sqlite, id),
      }))
      if (!place?.startClean || work?.root == null || work.holds_brought === 0)
        throw new HttpError(409, 'conflict', 'Nothing in this goal’s commits needs a clean start.')
      if (state !== 'paused' && state !== 'ended')
        throw new HttpError(409, 'conflict', 'This goal is still at work. Stop it first.')
      if (state === 'paused') {
        await write(id, (sqlite, now) => endGoal(sqlite, id, now))
        services.runner?.halt(id)
      }
      await place.startClean(work.root)
      await write(id, () => [])
      return answer(id)
    })
  })
}
