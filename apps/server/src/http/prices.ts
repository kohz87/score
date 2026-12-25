import {
  PersonPricesResponseSchema,
  PriceStatusSchema,
  PutPersonPriceRequestSchema,
  PutPriceSettingsSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { providerRef } from '../domain/model-provider-ref.ts'
import type { PriceJob } from '../domain/prices/job.ts'
import { createPriceStore } from '../domain/prices/store.ts'
import { HttpError } from '../errors.ts'
import { requestIdempotency } from './idempotency.ts'

const Params = z.object({ id: z.string().min(1).max(64) })

/** What models cost: the state of the price list, and the prices a person enters for a provider. */
export function registerPriceRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    /** Fake mode has none. */
    job: Pick<PriceJob, 'checkNow'> | undefined
    clock?: () => number
  },
): void {
  const { db, job, clock = Date.now } = deps
  const store = createPriceStore(db)
  const receipts = requestIdempotency(db, clock)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  // The contract asks it of every route under /api/model-providers.
  const onRequest = async (_: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
  }
  const status = () => PriceStatusSchema.parse(store.priceStatus(clock()))
  const providerId = (request: FastifyRequest): string => {
    const { id } = Params.parse(request.params)
    if (!providerRef(db.sqlite, id))
      throw new HttpError(404, 'not_found', 'Couldn’t find that model provider.')
    return id
  }

  app.get('/api/settings/prices', async () => status())
  app.put('/api/settings/prices', mutation, async (request) => {
    store.setUpdateDaily(PutPriceSettingsSchema.parse(request.body).updateDaily)
    return status()
  })
  app.post('/api/settings/prices/check', mutation, async () => {
    if (!job) throw new HttpError(409, 'unsupported', "Prices aren't checked in fake mode.")
    // A check that failed is in the status, as `lastProblem`.
    await job.checkNow()
    return status()
  })

  app.get('/api/model-providers/:id/prices', { onRequest }, async (request) => {
    const id = providerId(request)
    const items = store.personPrices(id)
    const pictures = items.map(({ model }) => model).filter((m) => store.takesPictures(id, m))
    const contextTokens = items.flatMap(({ model }) => {
      const tokens = store.typedWindow(id, model)
      return tokens === null ? [] : [{ model, tokens }]
    })
    return PersonPricesResponseSchema.parse({
      items,
      ...(pictures.length ? { pictures } : {}),
      ...(contextTokens.length ? { contextTokens } : {}),
    })
  })
  app.put('/api/model-providers/:id/prices', { ...mutation, onRequest }, async (request, reply) => {
    const id = providerId(request)
    const body = PutPersonPriceRequestSchema.parse(request.body)
    store.savePersonPrice(id, body, new Date(clock()).toISOString())
    return reply.code(204).send()
  })
}
