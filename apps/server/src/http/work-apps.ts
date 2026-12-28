import { isPhone, WorkAppDropSchema, WorkAppPutSchema, WorkAppsSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import { appsOf, checkApp, removeApp, saveApp } from '../work-apps/settings.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })
const NOT_HERE = 'Score can’t run apps for its agents here.'

/** How the app of a project is started (contract §8, decision 249): the only routes that change it, each a person's own act. */
export function registerWorkAppRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    /** Its `screens` is null in a server without them. */
    coding: Pick<CodingRuntime, 'screens'>
    security: Pick<SecurityPassword, 'verify'> | undefined
    clock?: (() => number) | undefined
  },
): void {
  const { db, coding, security, clock = Date.now } = deps
  const paired = { preHandler: humanGuard(app.pairing) }
  // Its body holds the password and what the app gets, so no receipt may confirm a guess at them.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const view = (agentId: string) => {
    const folders = db.read((sqlite) => appsOf(sqlite, agentId))
    return WorkAppsSchema.parse({
      unready: coding.screens ? coding.screens.unready() : NOT_HERE,
      folders,
    })
  }
  app.get('/api/coding-agents/:agentId/work-app', paired, (request) =>
    view(Params.parse(request.params).agentId),
  )
  app.put('/api/coding-agents/:agentId/work-app', mutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = WorkAppPutSchema.parse(request.body)
    if (isPhone(request.headers['user-agent']))
      throw new HttpError(403, 'forbidden', 'You can change this on a computer.')
    db.read((sqlite) => checkApp(sqlite, agentId, body))
    const seals = coding.screens?.seals
    if (!security || !seals) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(body.password, sessionKey(request.headers.cookie))
    db.tx((sqlite) => saveApp(sqlite, agentId, body, seals, new Date(clock()).toISOString()))
    return view(agentId)
  })
  // It only takes something away.
  app.delete('/api/coding-agents/:agentId/work-app', paired, (request) => {
    const { agentId } = Params.parse(request.params)
    const { folder } = WorkAppDropSchema.parse(request.query)
    db.tx((sqlite) => removeApp(sqlite, agentId, folder))
    return view(agentId)
  })
}
