import {
  isPhone,
  LongCommandAddSchema,
  LongWorkSettingsSchema,
  LongWorkSwitchSchema,
  LongWorkTurnSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import { addCommand, removeCommand } from '../runtimes/coding/long-work/list-store.ts'
import { turnLongWork } from '../runtimes/coding/long-work/settings.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })
const Named = Params.extend({ commandId: z.string().min(1).max(64) })

/** For what gives an agent or Score more: only at a computer, and only with the password. */
export const confirmer =
  (security: Pick<SecurityPassword, 'verify'> | undefined) =>
  async (request: FastifyRequest, password: string): Promise<void> => {
    if (isPhone(request.headers['user-agent']))
      throw new HttpError(403, 'forbidden', 'You can change this on a computer.')
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }

/** The settings of long work (contract §8, decision 245): the only routes that change them, each a person's own act. */
export function registerLongWorkSettingsRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    coding: Pick<CodingRuntime, 'longSettings'>
    security: Pick<SecurityPassword, 'verify'> | undefined
    clock?: (() => number) | undefined
  },
): void {
  const { db, coding, security, clock = Date.now } = deps
  const { longSettings: settings } = coding
  const paired = { preHandler: humanGuard(app.pairing) }
  // Its body holds the password, so no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  const view = async (agentId: string) => LongWorkSettingsSchema.parse(await settings.view(agentId))
  const now = () => new Date(clock()).toISOString()
  const confirm = confirmer(security)

  app.get('/api/coding-agents/:agentId/long-work', paired, (request) =>
    view(Params.parse(request.params).agentId),
  )
  app.put('/api/coding-agents/:agentId/long-work', mutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = LongWorkTurnSchema.parse(request.body)
    await settings.view(agentId)
    if (body.on) {
      await settings.mayTurnOn(agentId, body.rules)
      await confirm(request, body.password)
    }
    db.tx((sqlite) => {
      // The password took a moment: a file of the rules may have changed.
      if (body.on) {
        settings.rulesHold(agentId, body.rules)
        settings.goOnWithout(sqlite, agentId)
      }
      turnLongWork(sqlite, agentId, 'long_work', body.on)
    })
    return view(agentId)
  })
  app.put('/api/coding-agents/:agentId/long-work/background', mutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = LongWorkSwitchSchema.parse(request.body)
    const { offered } = await settings.view(agentId)
    if (!offered) throw new HttpError(422, 'unsupported', 'Long work isn’t there for this agent.')
    if (body.on) await confirm(request, body.password)
    db.tx((sqlite) => turnLongWork(sqlite, agentId, 'long_background', body.on))
    return view(agentId)
  })
  app.post('/api/coding-agents/:agentId/long-work/try-rules', paired, async (request) => {
    const { agentId } = Params.parse(request.params)
    z.strictObject({}).parse(request.body ?? {})
    await settings.tryRules(agentId)
    return view(agentId)
  })
  app.post('/api/coding-agents/:agentId/long-work/commands', mutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const { password, ...entry } = LongCommandAddSchema.parse(request.body)
    const { offered } = await settings.view(agentId)
    if (!offered) throw new HttpError(422, 'unsupported', 'Long work isn’t there for this agent.')
    await confirm(request, password)
    db.tx((sqlite) => addCommand(sqlite, agentId, entry, now()))
    return view(agentId)
  })
  app.delete(
    '/api/coding-agents/:agentId/long-work/commands/:commandId',
    paired,
    async (request) => {
      const { agentId, commandId } = Named.parse(request.params)
      await settings.view(agentId)
      db.tx((sqlite) => removeCommand(sqlite, agentId, commandId, now()))
      return view(agentId)
    },
  )
}
