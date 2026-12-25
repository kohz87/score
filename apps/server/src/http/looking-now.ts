import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { LookingRunner } from '../domain/looking/runner.ts'

const Body = z.strictObject({ what: z.enum(['look', 'brief']) })

/** Fake mode only: looks around or makes the brief at once, for the tests of the page. The settings and the limit count. */
export function registerFakeLooking(app: FastifyInstance, looking: LookingRunner): void {
  app.post('/api/fake/looking', { preHandler: [humanGuard(app.pairing)] }, async (request) => {
    await looking.now(Body.parse(request.body).what)
    return { ok: true }
  })
}
