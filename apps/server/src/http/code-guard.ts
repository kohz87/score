import type { FastifyInstance } from 'fastify'
import { humanGuard, requirePaired } from '../auth/human.ts'

/**
 * Where every route of Code is made (U4-9b). A paired browser is asked for twice: before a body is read, and once the whole
 * request is there, for a browser that was removed meanwhile could have held it back. `code-guard.test.ts` tries every writing
 * route, and finds one that was made elsewhere.
 */
export function codeRoutes(app: FastifyInstance, make: (scope: FastifyInstance) => void): void {
  void app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      requirePaired(app.pairing, request.headers.cookie)
      void reply.header('Cache-Control', 'no-store')
    })
    scope.addHook('preHandler', humanGuard(app.pairing))
    make(scope)
  })
}
