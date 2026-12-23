import {
  ForgetSharedBrowserRequestSchema,
  PutSharedBrowserRequestSchema,
  SharedBrowserSettingsSchema,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { keyReaders, type KeyReaderFacts } from '../domain/key-readers.ts'
import { sharedBrowserIsOn, turnSharedBrowser } from '../domain/shared-browser.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import type { ServerDesks } from '../start-server-desks.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

const NOTE =
  'Chrome runs here without its own inner sandbox. Score’s box still keeps it away from this computer and its network, but a page that breaks out of Chrome could reach every account this browser is signed in to. Sign in only to accounts your agents need.'
const NOT_ENDED =
  'Score couldn’t see that the shared browser has ended, so it deleted nothing. Try again in a moment.'

/** Turning the shared browser on and off, and forgetting it (contract section 27). Its screen is in `watch.ts`. */
export function registerSharedBrowserRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    port: EnginePort
    desks: Pick<ServerDesks, 'stopShared' | 'forgetShared'>
    /** Asked when a request comes: the server makes it after these routes. */
    security: () => Pick<SecurityPassword, 'verify'> | undefined
    facts: () => KeyReaderFacts
    clock?: (() => number) | undefined
  },
): void {
  const { db, ingest, port, desks, clock = Date.now } = deps
  const paired = { preHandler: humanGuard(app.pairing) }
  // Its body holds the password, so no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const settings = async () =>
    SharedBrowserSettingsSchema.parse({
      ...{ on: sharedBrowserIsOn(db.sqlite), note: NOTE },
      readers: keyReaders(await port.engines.listAgents(), deps.facts()),
    })
  async function confirm(request: FastifyRequest, password: string): Promise<void> {
    const security = deps.security()
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }

  app.get('/api/settings/shared-browser', paired, async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    return settings()
  })
  app.put('/api/settings/shared-browser', mutation, async (request) => {
    const { on, password } = PutSharedBrowserRequestSchema.parse(request.body)
    if (on) await confirm(request, password!)
    await ingest.submit({
      ...{ source: 'shared-browser', identity: `turned:${randomUUID()}` },
      apply: ({ sqlite, now }) => turnSharedBrowser(sqlite, on, now),
    })
    if (!on) await desks.stopShared()
    return settings()
  })
  app.post('/api/shared-browser/forget', mutation, async (request, reply) => {
    const { password } = ForgetSharedBrowserRequestSchema.parse(request.body)
    await confirm(request, password)
    if (!(await desks.forgetShared())) throw new HttpError(409, 'conflict', NOT_ENDED)
    return reply.code(204).send()
  })
}
