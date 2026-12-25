import {
  CreateRepeatingJobSchema,
  MoveRepeatingJobSchema,
  MovedRepeatingJobSchema,
  PatchRepeatingJobSchema,
  RepeatingJobSchema,
  RepeatingJobsResponseSchema,
  RoutinesPinnedSchema,
  type RepeatingJob,
  type RoutinesNotPinned,
  type RoutineSummary,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { bothParts, engineCan, ownerOfJob, ownerOfRoutine } from '../engines/own-work.ts'
import type { EnginePort } from '../engines/registry.ts'
import { requestIdempotency } from './idempotency.ts'
import { withoutJobTexts } from './job-texts.ts'
import { agentPausedAt, assertAgentAdmits } from '../domain/agent-lifecycle.ts'
import { readAgentNames } from '../domain/agents.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'
import { jobsOf } from '../domain/repeating/store.ts'
import { teamPausedAt } from '../domain/team-pause.ts'
import { HttpError } from '../errors.ts'
import { moveTarget, repeatingJob, retitleTarget, setTarget } from '../domain/routine-targets.ts'

const AgentParamsSchema = z.object({ agentId: z.string().min(1).max(256) })
const RoutineParamsSchema = z.object({ routineId: z.string().min(1).max(256) })

/** One of Score's own jobs is whole already; to one of Hermes' Score adds whose it is and where its results go. */
export const jobView = (sqlite: DatabaseSync, one: RoutineSummary): RepeatingJob =>
  isOwn(one) ? RepeatingJobSchema.parse(one) : repeatingJob(sqlite, one)
const isOwn = (one: RoutineSummary) => one.by === 'score'

/** The same for a browser that isn't paired, in the shape of the list across agents. */
export const jobWithoutTexts = (one: RepeatingJob): RepeatingJob => ({
  ...withoutJobTexts(one),
  agentId: one.agentId,
  nextRunAt: one.nextRunAt,
  provider: null,
  deliverTo: null,
})

const KeySchema = z.string().regex(/^[\x21-\x7e]{1,256}$/)

const noModel = () =>
  new HttpError(409, 'conflict', 'Couldn’t read the agent’s model, so no job was kept.')

export function registerRoutineRoutes(
  app: FastifyInstance,
  port: EnginePort,
  db?: ScoreDb,
  clock = Date.now,
): void {
  const stamp = () => new Date(clock()).toISOString()
  const asJob = (one: RoutineSummary): RepeatingJob => ({
    ...one,
    agentId: ownerOfRoutine(one.id),
    nextRunAt: one.nextRunAt ?? null,
    provider: one.provider ?? null,
    deliverTo: null,
  })
  // The chat is checked before Hermes changes anything, so a bad one never leaves a half-made change.
  const assertChat = (roomId: string | null | undefined) => {
    if (
      db &&
      roomId &&
      !db.read((sqlite) => sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(roomId))
    )
      throw new HttpError(400, 'bad_request', 'Couldn’t find that chat.')
  }
  const receipts = requestIdempotency(db, clock)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  app.get('/api/agents/:agentId/routines', async (request) => {
    const { agentId } = AgentParamsSchema.parse(request.params)
    const items = await port.listRoutines(agentId)
    return app.pairing.isPaired(request.headers.cookie)
      ? { items }
      : { items: items.map(withoutJobTexts), needsPairing: true }
  })
  app.post('/api/agents/:agentId/routines', mutation, async (request) => {
    const { agentId } = AgentParamsSchema.parse(request.params)
    if (db) assertAgentAdmits(db.sqlite, agentId)
    const req = CreateRepeatingJobSchema.parse(request.body)
    const key = KeySchema.parse(request.headers['idempotency-key'] ?? randomUUID())
    assertChat(req.deliverTo)
    const made = await port.createRoutine(agentId, req, key, {})
    // Decision 183: where the results of a Hermes job go is Score's own.
    if (db && req.deliverTo && !isOwn(made))
      db.tx((sqlite) => setTarget(sqlite, made.id, req.deliverTo!, made.title, stamp()))
    return db ? db.read((sqlite) => jobView(sqlite, made)) : made
  })
  // Decision 183: every agent's repeating jobs, for Tasks › Repeating; an agent whose jobs can't be read is named.
  app.get('/api/routines', async (request) => {
    // Without Hermes the team can be unreadable too; Score remembers who was in it.
    const team = await port.engines.listAgents().catch((error: unknown) => {
      if (!db) throw error
      return db.read(readAgentNames)
    })
    const agents = team.filter(({ id }) => engineCan(port.engines.engineOf(id), 'schedules'))
    const unreadable: string[] = []
    // Side by side: when Hermes never answers, the page waits once and not once for each agent.
    const listed = await Promise.all(
      agents.map(({ id }) =>
        bothParts(port.listRoutines(id)).then(
          (read) => {
            if (read.unreadable) unreadable.push(id)
            return read.items
          },
          () => {
            unreadable.push(id)
            return []
          },
        ),
      ),
    )
    const items = db
      ? db.read((sqlite) => listed.flat().map((one) => jobView(sqlite, one)))
      : listed.flat().map(asJob)
    // Jobs of an agent that was removed, or can't have them any more: turned off, and still a person's to delete or move.
    const asked = new Set(agents.map(({ id }) => id))
    if (db)
      items.push(...db.read((sqlite) => jobsOf(sqlite)).filter((one) => !asked.has(one.agentId)))
    return RepeatingJobsResponseSchema.parse(
      app.pairing.isPaired(request.headers.cookie)
        ? { items, unreadable }
        : { items: items.map(jobWithoutTexts), unreadable, needsPairing: true },
    )
  })
  app.post('/api/routines/:routineId/move', mutation, async (request) => {
    const { routineId } = RoutineParamsSchema.parse(request.params)
    const { agentId, accepts } = MoveRepeatingJobSchema.parse(request.body)
    if (db) assertAgentAdmits(db.sqlite, agentId)
    const key = KeySchema.parse(request.headers['idempotency-key'] ?? randomUUID())
    const moved = await port.moveRoutine(routineId, agentId, key, accepts)
    // Results follow a Hermes job, also when the old copy is still there (the person removes it). One of Score's works in
    // its own chat, and the job it was copied from keeps its place.
    if (db && !isOwn(moved.job) && moved.job.id !== routineId)
      db.tx((sqlite) => moveTarget(sqlite, routineId, moved.job.id, stamp()))
    return MovedRepeatingJobSchema.parse({
      job: db ? db.read((sqlite) => jobView(sqlite, moved.job)) : asJob(moved.job),
      leftBehind: moved.leftBehind,
    })
  })
  // Decision 182: before the agent's model changes, keep its following jobs on the model it has now.
  app.post('/api/agents/:agentId/routines/pin', mutation, async (request) => {
    const { agentId } = AgentParamsSchema.parse(request.params)
    // Each keeper's jobs are pinned whatever the other says.
    const [own] = await Promise.allSettled([pinOwn(agentId)])
    const [hermes] = await Promise.allSettled([port.pinFollowingRoutines(agentId)])
    if (hermes.status === 'fulfilled' && own.status === 'fulfilled')
      return RoutinesPinnedSchema.parse({ pinned: [...hermes.value, ...own.value] })
    const refused = hermes.status === 'rejected' ? hermes : (own as PromiseRejectedResult)
    throw await notPinned(agentId, refused.reason)
  })
  /** The refusal, with the jobs that still follow the agent's model. */
  async function notPinned(agentId: string, cause: unknown): Promise<unknown> {
    if (!(cause instanceof HttpError) || cause.status === 404) return cause
    const left = await bothParts(port.listRoutines(agentId)).catch(() => null)
    const details: RoutinesNotPinned = {
      notPinned: (left?.items ?? [])
        .filter((one) => !one.model)
        .map(({ id, title }) => ({ id, title })),
      unreadable: left?.unreadable ?? true,
    }
    return new HttpError(cause.status, cause.code, cause.message, details)
  }
  /** Hermes pins only its own jobs; Score's follow the agent's model too, so they are kept here. */
  async function pinOwn(agentId: string): Promise<string[]> {
    const following = db
      ? db.read((sqlite) => jobsOf(sqlite, agentId)).filter((one) => !one.model)
      : []
    if (!following.length) return []
    const pin = keptModel(agentId) ?? (await hermesModel(agentId))
    for (const { id } of following) await port.patchRoutine(id, { model: pin })
    return following.map(({ id }) => id)
  }
  /** The model Score itself keeps for the agent; null for one Hermes runs. A coding program has no endpoint to name. */
  function keptModel(agentId: string): { model: string; provider: string | null } | null {
    if (!db) return null
    const own = getScoreAgent(db.sqlite, agentId)
    if (own) return { model: own.model.model, provider: own.model.providerId }
    const program = getCodingAgent(db.sqlite, agentId)
    if (program && !program.model) throw noModel()
    return program?.model ? { model: program.model, provider: null } : null
  }
  async function hermesModel(agentId: string): Promise<{ model: string; provider: string | null }> {
    const agent = (await port.engines.listAgentDetails()).find(({ id }) => id === agentId)
    if (!agent?.model) throw noModel()
    const { id: model, via } = agent.model
    const offers = (await port.listModels(undefined, undefined, Infinity).catch(() => [])).filter(
      (one) => one.model === model,
    )
    const offer =
      offers.find((one) => one.provider === via || one.providerLabel === via) ??
      (offers.length === 1 ? offers[0] : undefined)
    return { model, provider: offer?.provider || null }
  }
  app.patch('/api/routines/:routineId', mutation, async (request) => {
    const { routineId } = RoutineParamsSchema.parse(request.params)
    const req = PatchRepeatingJobSchema.parse(request.body)
    assertChat(req.deliverTo)
    const patched = await port.patchRoutine(routineId, req, {})
    if (!db || isOwn(patched)) return patched
    db.tx((sqlite) => {
      if (req.deliverTo !== undefined)
        setTarget(sqlite, routineId, req.deliverTo, patched.title, stamp())
      else if (req.title !== undefined) retitleTarget(sqlite, routineId, patched.title)
    })
    return db.read((sqlite) => jobView(sqlite, patched))
  })
  app.delete('/api/routines/:routineId', mutation, async (request) => {
    const { routineId } = RoutineParamsSchema.parse(request.params)
    await port.deleteRoutine(routineId)
    return { id: routineId }
  })
  app.post('/api/routines/:routineId/run', mutation, async (request) => {
    const { routineId } = RoutineParamsSchema.parse(request.params)
    if (db) {
      const agentId = db.read((sqlite) => ownerOfJob(sqlite, routineId))
      if (agentId === null)
        throw new HttpError(404, 'not_found', 'Couldn’t find that repeating job.')
      assertAgentAdmits(db.sqlite, agentId)
      // A routine started by hand is work like any other: the holds apply.
      if (teamPausedAt(db.sqlite) !== null || agentPausedAt(db.sqlite, agentId) !== null)
        throw new HttpError(
          409,
          'paused',
          'Work is paused. Resume the team or the agent before running a routine.',
        )
    }
    await port.runRoutine(routineId)
    return { id: routineId, queued: true }
  })
}
