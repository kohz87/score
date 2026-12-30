import {
  GetLinuxDesktopDriverRequestSchema,
  isPhone,
  LinuxDesktopDriverSchema,
  type LinuxDesktopDriver,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { DriverKeeper } from '../desks/desktop/driver/keeper.ts'
import { DRIVER_PIN } from '../desks/desktop/driver/pin.ts'
import { HttpError } from '../errors.ts'
import { sessionKey } from './session.ts'

/** The desktops of all agents, whoever runs them. */
export interface DesktopsOff {
  /** The names of the agents whose switch is on. */
  usedBy(this: void): Promise<string[]>
  /** Every switch, in one write. Answers whose were on. */
  turnOff(this: void): Promise<string[]>
  /** Resolves when all of them have ended; the turns that had them are told so. Never rejects. */
  stop(this: void, ids: string[]): Promise<void>
}

/** No desktop starts from now on; the switches go off, at the same moment whatever is on, and then it is deleted (LD-21). */
export async function removeDriver(
  driver: Pick<DriverKeeper, 'remove'>,
  desktops: Pick<DesktopsOff, 'turnOff' | 'stop'>,
): Promise<void> {
  let stopped: Promise<void> | undefined
  await driver.remove(async () => {
    stopped = desktops.stop(await desktops.turnOff())
  })
  await stopped
}

/**
 * The program that operates a Linux desktop (contract section 27, decision 264). These routes are the only way to get it: a paired
 * person at a computer, with the security password. Nothing else in Score calls `fetch` of its keeper.
 */
export function registerLinuxDesktopRoutes(
  app: FastifyInstance,
  deps: {
    driver: Pick<DriverKeeper, 'now' | 'fetch' | 'remove'>
    desktops: DesktopsOff
    /** Asked when a request comes: the server makes it after these routes. */
    security: () => Pick<SecurityPassword, 'verify'> | undefined
  },
): void {
  const { driver, desktops } = deps
  const paired = {
    onRequest: async (_: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
    },
    preHandler: [humanGuard(app.pairing)],
  }
  const atComputer = (request: FastifyRequest) => {
    if (isPhone(request.headers['user-agent']))
      throw new HttpError(403, 'forbidden', 'You can change this on a computer.')
  }
  const view = async (): Promise<LinuxDesktopDriver> => {
    const { version, source, licences, archive } = DRIVER_PIN
    const about = { version, source, licences, bytes: archive.bytes }
    const usedBy = await desktops.usedBy()
    return LinuxDesktopDriverSchema.parse({ short: null, ...driver.now(), ...about, usedBy })
  }

  app.get('/api/settings/linux-desktop/driver', paired, view)
  app.post('/api/settings/linux-desktop/driver', paired, async (request, reply) => {
    atComputer(request)
    const { password } = GetLinuxDesktopDriverRequestSchema.parse(request.body)
    const security = deps.security()
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
    driver.fetch()
    return reply.code(202).send(await view())
  })
  app.delete('/api/settings/linux-desktop/driver', paired, async (request) => {
    atComputer(request)
    await removeDriver(driver, desktops)
    return view()
  })
}
