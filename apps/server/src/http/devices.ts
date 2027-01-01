import {
  AppUpdatesSchema,
  ConfirmPhoneRequestSchema,
  DevicesPasswordRequestSchema,
  DevicesSchema,
  PhoneLinkCodeSchema,
  PutAppUpdatesRequestSchema,
  PutDoorAddressRequestSchema,
  PutDoorRequestSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import type { AppUpdates } from '../domain/app-updates/app-updates.ts'
import { HttpError } from '../errors.ts'
import type { Door } from '../phone/door.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

const ROOT = '/api/settings/devices'

/**
 * Settings › Devices (decision 232, contract section 33): only a paired browser, and no tool, hook or app has a way here. What lets
 * more in takes the security password; what shuts something out takes none, so that nobody looks for a password in a hurry.
 */
export function registerDeviceRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    clock: () => number
    door: Door
    security: SecurityPassword
    appUpdates: AppUpdates
  },
): void {
  const { db, clock, door, security, appUpdates } = deps
  const onRequest = async (_: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
  }
  const paired = humanGuard(app.pairing)
  // The password is in some of these: no receipt may keep or confirm it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    onRequest,
    preHandler: [paired, receipts.preHandler],
    onSend: receipts.onSend,
  }
  const pageOf = (request: FastifyRequest) => sessionKey(request.headers.cookie)
  const devices = (request: FastifyRequest) => DevicesSchema.parse(door.devices(pageOf(request)))
  const verify = (request: FastifyRequest, password: string) =>
    security.verify(password, pageOf(request))

  app.get(ROOT, { onRequest, preHandler: paired }, async (request) => devices(request))
  app.put(`${ROOT}/door`, mutation, async (request) => {
    const body = PutDoorRequestSchema.parse(request.body)
    if (body.on) {
      await verify(request, body.password)
      await door.switchOn()
    } else await door.switchOff()
    return devices(request)
  })
  app.put(`${ROOT}/address`, mutation, async (request) => {
    const { password, port, outside } = PutDoorAddressRequestSchema.parse(request.body)
    await verify(request, password)
    door.setAddress({ port, outside })
    return devices(request)
  })
  /** Another key for Score. Every phone goes with the old one. */
  app.post(`${ROOT}/renew`, mutation, async (request) => {
    await verify(request, DevicesPasswordRequestSchema.parse(request.body).password)
    await door.renew()
    return devices(request)
  })
  app.delete(`${ROOT}/phones/:phoneId`, mutation, async (request) => {
    door.remove(z.object({ phoneId: z.uuid() }).parse(request.params).phoneId)
    return devices(request)
  })

  /** New versions of the app from GitHub (decision 282). Without a password: only what the owner signed is ever taken. */
  const updates = async () => AppUpdatesSchema.parse(await appUpdates.status())
  app.get(`${ROOT}/app`, { onRequest, preHandler: paired }, updates)
  app.put(`${ROOT}/app`, mutation, async (request) => {
    appUpdates.setOn(PutAppUpdatesRequestSchema.parse(request.body).on)
    return updates()
  })
  app.post(`${ROOT}/app/check`, mutation, async () => {
    if (!appUpdates.asks)
      throw new HttpError(409, 'unsupported', 'This Score doesn’t ask GitHub for the app.')
    // A look that failed is in the answer, as `lastProblem`.
    await appUpdates.checkNow()
    return updates()
  })

  // Without a receipt: it would hold the secret. Asked for twice, the first code just ends.
  app.post(`${ROOT}/link`, { onRequest, preHandler: paired }, async (request) => {
    await verify(request, DevicesPasswordRequestSchema.parse(request.body).password)
    return PhoneLinkCodeSchema.parse(await door.beginLink(pageOf(request)))
  })
  app.post(`${ROOT}/link/confirm`, mutation, async (request) => {
    door.confirmLink(pageOf(request), ConfirmPhoneRequestSchema.parse(request.body))
    return devices(request)
  })
  app.delete(`${ROOT}/link`, mutation, async (request) => {
    door.endLink(pageOf(request))
    return devices(request)
  })
}
