import { randomUUID } from 'node:crypto'
import {
  GoalResponseSchema,
  GoalTakeOverRequestSchema,
  GoalVersionRequestSchema,
  onlyUntouched,
  OpenGoalResponseSchema,
  PutGoalRequestSchema,
  StartedGoalsResponseSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { endGoal, goOn, saveOrders, startGoal, stopGoal, takeOver } from '../domain/goals/acts.ts'
import { readDraft, withDraft } from '../domain/goals/draft.ts'
import { agentsOf, onTheList } from '../domain/goals/orders.ts'
import type { GoalServices } from '../domain/goals/seam.ts'
import { goalRow, lastStarted, newestOrders, openGoal } from '../domain/goals/store.ts'
import { goalView, startedGoals } from '../domain/goals/view.ts'
import type { GoalPlace } from '../domain/goals/work/place.ts'
import { defaultJobId } from '../domain/job-sessions.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'
import { assertHasGit } from './goal-git.ts'

const ParamsSchema = z.object({ id: z.string().min(1) })
const QuerySchema = z.object({ roomId: z.string().min(1), jobId: z.string().min(1).optional() })
const LATER = 'The goal was changed somewhere else. Read it again before you go on.'
const OVER = 'The goal was started or discarded meanwhile, so the draft was thrown away.'

/** The card of a goal (decision 240). It is made by the person's message; everything here needs a paired browser. */
export function registerGoalRoutes(
  app: FastifyInstance,
  {
    db,
    ingest,
    place,
    services,
  }: {
    db: ScoreDb
    ingest: Pick<Ingest, 'submit'>
    place?: Pick<GoalPlace, 'git'> | undefined
    services: GoalServices
  },
): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  const read = (id: string) => {
    const { asOfSeq, data } = snapshot(db, (sqlite) => goalView(sqlite, id, services))
    return GoalResponseSchema.parse({ asOfSeq, goal: data })
  }
  const write = async (
    id: string,
    apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ) => {
    await ingest.submit({
      source: 'goals',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })
    return read(id)
  }

  app.get('/api/goals', (request) => {
    const { roomId, jobId } = QuerySchema.parse(request.query)
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const job = jobId ?? defaultJobId(sqlite, roomId)
      const open = job === null ? null : openGoal(sqlite, job)
      return {
        goal: open?.room_id === roomId ? goalView(sqlite, open.id, services) : null,
        last: job === null ? null : lastStarted(sqlite, { roomId, jobId: job }),
      }
    })
    return OpenGoalResponseSchema.parse({ asOfSeq, ...data })
  })
  app.get('/api/goals/started', () => {
    const { asOfSeq, data } = snapshot(db, startedGoals)
    return StartedGoalsResponseSchema.parse({ asOfSeq, goals: data })
  })
  app.get('/api/goals/:id', (request) => read(ParamsSchema.parse(request.params).id))
  app.put('/api/goals/:id', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const card = PutGoalRequestSchema.parse(request.body)
    return write(id, (sqlite, now) => saveOrders(sqlite, id, card, { services, now }))
  })
  app.post('/api/goals/:id/start', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const { version } = GoalVersionRequestSchema.parse(request.body)
    await assertHasGit(db, place, id)
    const goal = await write(id, (sqlite, now) => startGoal(sqlite, id, version, { services, now }))
    services.runner?.wake(id)
    return goal
  })
  app.post('/api/goals/:id/stop', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const goal = await write(id, (sqlite, now) => stopGoal(sqlite, id, now))
    services.runner?.halt(id)
    return goal
  })
  app.post('/api/goals/:id/go-on', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const goal = await write(id, (sqlite, now) => goOn(sqlite, id, { services, now }))
    services.runner?.wake(id)
    return goal
  })
  app.post('/api/goals/:id/take-over', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const { agentId } = GoalTakeOverRequestSchema.parse(request.body)
    const goal = await write(id, (sqlite, now) => takeOver(sqlite, id, agentId, { services, now }))
    services.runner?.wake(id)
    return goal
  })
  app.post('/api/goals/:id/end', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const goal = await write(id, (sqlite, now) => endGoal(sqlite, id, now))
    services.runner?.halt(id)
    return goal
  })
  app.post('/api/goals/:id/draft', guard, async (request) => {
    const { id } = ParamsSchema.parse(request.params)
    const { version } = GoalVersionRequestSchema.parse(request.body)
    const { drafter } = services
    if (!drafter) throw new HttpError(409, 'no_drafter', 'This Score can’t write a draft yet.')
    const asked = db.read((sqlite) => {
      const goal = goalRow(sqlite, id)
      if (goal.state !== 'filling' || goal.version !== version)
        throw new HttpError(409, 'conflict', LATER)
      const { orders } = newestOrders(sqlite, id)
      if (!orders.text.trim())
        throw new HttpError(422, 'not_ready', 'Write a few words about what you want first.')
      return orders
    })
    const raw = await drafter.draft({ goalId: id, agentId: asked.starts, text: asked.text })
    return write(id, (sqlite, now) => {
      const { agents } = onTheList(asked, agentsOf(sqlite, id))
      const draft = readDraft(raw, new Set(agents.map(({ agentId }) => agentId)))
      if (!draft) throw new HttpError(502, 'no_draft', 'The answer was no draft. Try again.')
      const { state, version } = goalRow(sqlite, id)
      if (state !== 'filling') throw new HttpError(409, 'conflict', OVER)
      // What was written on the card while it was drafted stays.
      const drafted = withDraft(asked, draft, randomUUID)
      const orders = onlyUntouched(asked, drafted, newestOrders(sqlite, id).orders)
      return saveOrders(sqlite, id, { version, orders }, { services, now })
    })
  })
}
