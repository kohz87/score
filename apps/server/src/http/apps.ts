import {
  AppCheckRequestSchema,
  AppCreateRequestSchema,
  AppDetailSchema,
  AppIdSchema,
  AppPatchSchema,
  AppRefreshRequestSchema,
  AppStateRequestSchema,
  AppVersionRequestSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { App, Apps } from '../apps/apps.ts'
import { scriptsIn } from '../apps/browsers.ts'
import { sendApp } from '../apps/serve.ts'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { requestIdempotency } from './idempotency.ts'
import { sendPage } from './page-view.ts'

const Params = z.object({ id: AppIdSchema })
const VersionParams = Params.extend({
  n: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .transform(Number),
})
const PageQuery = z.object({ still: z.enum(['1']).optional() })
const appId = (request: FastifyRequest) => Params.parse(request.params).id
/** An answer sent again holds up to 50 versions, and names of agents. */
const ANSWER_MAX_BYTES = 1024 * 1024

/**
 * Apps (contract section 29), but for asking a model. Only a paired browser gets here, and it is always
 * the person who asks.
 */
export function registerAppRoutes(
  app: FastifyInstance,
  { db, apps, clock }: { db: ScoreDb; apps: Apps; clock?: () => number },
): void {
  const guard = { preHandler: humanGuard(app.pairing) }
  const receipts = requestIdempotency(db, clock, ANSWER_MAX_BYTES)
  const once = { preHandler: [guard.preHandler, receipts.preHandler], onSend: receipts.onSend }
  const detail = (request: FastifyRequest, read: App) =>
    AppDetailSchema.parse({ ...read, scripts: scriptsIn(request.headers) })

  app.get('/api/apps', guard, async ({ headers }) => ({
    apps: apps.list(),
    scripts: scriptsIn(headers),
  }))
  app.post('/api/apps', once, async (request, reply) => {
    const made = await apps.create(AppCreateRequestSchema.parse(request.body))
    return reply.code(201).send(detail(request, made))
  })
  app.post('/api/apps/check', guard, async (request) =>
    apps.check(AppCheckRequestSchema.parse(request.body)),
  )
  app.get('/api/apps/:id', guard, async (request) => detail(request, apps.read(appId(request))))
  app.patch('/api/apps/:id', once, async (request) => {
    const patch = AppPatchSchema.parse(request.body)
    return detail(request, await apps.change(appId(request), patch))
  })
  app.delete('/api/apps/:id', once, async (request, reply) => {
    await apps.remove(appId(request))
    return reply.code(204).send()
  })
  app.post('/api/apps/:id/undelete', once, async (request) =>
    detail(request, await apps.undelete(appId(request))),
  )

  app.post('/api/apps/:id/versions', once, async (request) => {
    const file = AppVersionRequestSchema.parse(request.body)
    const { app: saved, changed } = await apps.saveVersion(appId(request), file)
    return { app: detail(request, saved), changed }
  })
  for (const what of ['accept', 'decline', 'restore'] as const)
    app.post(`/api/apps/:id/versions/:n/${what}`, once, async (request) => {
      const { id, n } = VersionParams.parse(request.params)
      return detail(request, await apps.decide(id, n, what))
    })
  app.delete('/api/apps/:id/versions/:n', once, async (request) => {
    const { id, n } = VersionParams.parse(request.params)
    return detail(request, await apps.decide(id, n, 'forget'))
  })
  app.get('/api/apps/:id/versions/:n/page', guard, async (request, reply) => {
    const { id, n } = VersionParams.parse(request.params)
    const { still } = PageQuery.parse(request.query)
    // Kept in the text, for its bytes, a byte order mark would be a letter in the page around it.
    const html = apps.page(id, n).replace(/^\uFEFF/, '')
    return still === '1' ? sendPage(reply, html) : sendApp(request, reply, html)
  })

  // The only way in to a refresh that no schedule starts. Sent again after a lost answer it starts no second one.
  app.post('/api/apps/:id/refresh', guard, async (request) => {
    const { why } = AppRefreshRequestSchema.parse(request.body)
    return apps.refresh(appId(request), why)
  })
  app.get('/api/apps/:id/data', guard, async (request) => apps.data(appId(request)))
  app.put('/api/apps/:id/state', guard, async (request, reply) => {
    const { state } = AppStateRequestSchema.parse(request.body)
    apps.saveState(appId(request), state)
    return reply.code(204).send()
  })
}
