import type { FastifyInstance } from 'fastify'
import { serverOrigin, type Config } from '../config.ts'
import { HttpError } from '../errors.ts'
import { passageOf } from './door-passage.ts'
import { HOOK_PATH } from './remote.ts'

const mutatingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]']

function originAliases(origin: string): string[] {
  const url = new URL(origin)
  if (!loopbackHosts.includes(url.hostname)) return [origin]
  return loopbackHosts.map((hostname) => {
    url.hostname = hostname
    return url.origin
  })
}

/** The browser origins that may make changes (also the only ones passkey ceremonies may run on). */
export function allowedOriginsFor(config: Config): Set<string> {
  return new Set(
    config.remote?.origins ?? [config.webOrigin, serverOrigin(config)].flatMap(originAliases),
  )
}

export function registerCsrfGuard(app: FastifyInstance, config: Config): void {
  const allowedOrigins = allowedOriginsFor(config)
  app.addHook('onRequest', async (request) => {
    const door = passageOf(request)
    const strict = door !== null || config.remote !== undefined
    // Fastify decodes route paths, so a raw URL prefix alone can miss encoded /api requests.
    const path = (request.routeOptions.url ?? request.url).split('?', 1)[0] ?? ''
    if ((!strict && !path.startsWith('/api/')) || !mutatingMethods.has(request.method)) return
    // A webhook call comes from an outside app, not a browser; its signature authenticates it (PLAN 11.1d).
    if (!door && request.method === 'POST' && HOOK_PATH.test(request.url.split('?', 1)[0] ?? ''))
      return

    if (request.headers['x-score-client'] !== 'web')
      throw new HttpError(
        403,
        'forbidden',
        'Score makes changes only for its own page. The header “x-score-client: web” is missing.',
      )
    const origin = request.headers.origin
    if (
      (strict && origin === undefined) ||
      (origin !== undefined && !(door ? origin === door.origin : allowedOrigins.has(origin)))
    ) {
      throw new HttpError(403, 'forbidden', 'Score doesn’t accept requests from this origin.')
    }
  })
}
