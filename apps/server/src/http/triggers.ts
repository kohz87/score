import { randomUUID } from 'node:crypto'
import {
  TriggerCreateRequestSchema,
  TriggerCreatedSchema,
  TriggerSecretSchema,
  TriggerSchema,
  TriggersResponseSchema,
  TriggerUpdateRequestSchema,
} from '@score/contract'
import type { FastifyInstance, preHandlerHookHandler } from 'fastify'
import { z } from 'zod'
import type { Sealer } from '../auth/sealing.ts'
import type { ScoreDb } from '../db/index.ts'
import {
  createTrigger,
  deleteTrigger,
  listTriggers,
  rotateTrigger,
  triggerSecret,
  updateTrigger,
} from '../domain/triggers/triggers.ts'
import { startReportBack } from '../domain/triggers/report-back.ts'
import { jobEvent } from '../domain/exchanges/store.ts'
import { assertJobOpen } from '../domain/exchanges/job-life.ts'
import type { Ingest } from '../hub/ingest.ts'
import { registerTriggerHooks } from './trigger-hooks.ts'

// Webhook triggers (PLAN 11.1d, contract "Triggers"): the person's side, behind pairing. What an outside app calls is in
// `trigger-hooks.ts`.
export function registerTriggerRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    seal: Sealer
    /** The paired-browser guard for every change (no idempotency receipts: answers can hold the secret). */
    guard: { preHandler: preHandlerHookHandler[] }
    /** Where people and apps reach Score; null when only this machine can (local mode: the app needs a tunnel). */
    origin: string | null
    /** Starts the lead's turn the call queued. */
    redispatch: () => void
    clock?: () => number
  },
): void {
  const { db, ingest, seal, guard, origin, redispatch } = deps
  const clock = deps.clock ?? Date.now
  const Params = z.object({ triggerId: z.string().min(1).max(64) })
  registerTriggerHooks(app, { db, ingest, seal, redispatch, clock })

  app.get('/api/triggers', guard, async () =>
    TriggersResponseSchema.parse({ items: db.read((sqlite) => listTriggers(sqlite, origin)) }),
  )
  app.post('/api/triggers', guard, async (request, reply) => {
    const body = TriggerCreateRequestSchema.parse(request.body)
    const made = db.tx((sqlite) =>
      createTrigger(sqlite, seal, body, origin, new Date(clock()).toISOString()),
    )
    // The secret is shown in full here, once; later only to a paired browser (GET …/secret).
    return reply
      .code(201)
      .header('cache-control', 'no-store')
      .send(TriggerCreatedSchema.parse(made))
  })
  app.patch('/api/triggers/:triggerId', guard, async (request) => {
    const { triggerId } = Params.parse(request.params)
    const body = TriggerUpdateRequestSchema.parse(request.body)
    return TriggerSchema.parse(
      db.tx((sqlite) =>
        updateTrigger(sqlite, triggerId, body, origin, new Date(clock()).toISOString()),
      ),
    )
  })
  app.delete('/api/triggers/:triggerId', guard, async (request, reply) => {
    const { triggerId } = Params.parse(request.params)
    db.tx((sqlite) => deleteTrigger(sqlite, triggerId, new Date(clock()).toISOString()))
    return reply.code(204).send()
  })
  // A trigger-started job's report-back: the person's "Send the result back" and Try again.
  app.post('/api/jobs/:jobId/report-back', guard, async (request) => {
    const { jobId } = z.object({ jobId: z.string().min(1).max(64) }).parse(request.params)
    await ingest.submit({
      source: 'triggers',
      identity: randomUUID(),
      apply: ({ sqlite }) => {
        // Report-back starts a lead turn in the job: not in a closed or deleted one (decision 121).
        assertJobOpen(sqlite, jobId)
        startReportBack(sqlite, jobId, new Date(clock()).toISOString())
        return jobEvent(sqlite, jobId)
      },
    })
    redispatch()
    return { ok: true }
  })
  app.get('/api/triggers/:triggerId/secret', guard, async (request, reply) => {
    void reply.header('cache-control', 'no-store')
    const { triggerId } = Params.parse(request.params)
    return TriggerSecretSchema.parse({
      secret: db.read((sqlite) => triggerSecret(sqlite, seal, triggerId)),
    })
  })
  app.post('/api/triggers/:triggerId/rotate', guard, async (request, reply) => {
    void reply.header('cache-control', 'no-store')
    const { triggerId } = Params.parse(request.params)
    return TriggerSecretSchema.parse({
      secret: db.tx((sqlite) =>
        rotateTrigger(sqlite, seal, triggerId, new Date(clock()).toISOString()),
      ),
    })
  })
}
