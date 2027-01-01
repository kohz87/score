import type { FastifyInstance } from 'fastify'
import { HttpError } from './errors.ts'

/**
 * Only a path is a target here. HTTP also knows `GET http://host/path`, for proxies, and `OPTIONS *`. The router cuts the host off and
 * runs the route behind it, while a check that reads `request.url` sees another path: so no listener of Score takes them. Before every
 * other hook that reads the address.
 */
export function refuseForeignTargets(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/'))
      throw new HttpError(400, 'bad_request', 'Score couldn’t read the address of that request.')
  })
}
