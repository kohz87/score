import { AppAskRequestSchema, AppAskResponseSchema, AppIdSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Asker } from '../apps/ask.ts'
import { humanGuard } from '../auth/human.ts'

const Params = z.object({ id: AppIdSchema })

/** An app's question to a model (contract section 29). Closing the app ends the question; what it used still counts. */
export function registerAppAskRoutes(app: FastifyInstance, { asker }: { asker: Asker }): void {
  app.post('/api/apps/:id/ask', { preHandler: humanGuard(app.pairing) }, async (request, reply) => {
    const { id } = Params.parse(request.params)
    const question = AppAskRequestSchema.parse(request.body)
    const left = new AbortController()
    reply.raw.once('close', () => left.abort())
    return AppAskResponseSchema.parse(await asker.ask(id, question, left.signal))
  })
}
