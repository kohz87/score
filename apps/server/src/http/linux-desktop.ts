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

/**
 * The program that operates a Linux desktop (contract section 27, decision 264). These routes are the only way to get it: a paired
 * person at a computer, with the security password. Nothing else in Score calls `fetch` of its keeper.
 */
export function registerLinuxDesktopRoutes(
  app: FastifyInstance,
  deps: {
    driver: Pick<DriverKeeper, 'now' | 'fetch' | 'remove'>
    /** Asked when a request comes: the server makes it after these routes. */
    security: () => Pick<SecurityPassword, 'verify'> | undefined
  },
): void {
  const { driver } = deps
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
  const view = (): LinuxDesktopDriver => {
    const { version, source, licences, archive } = DRIVER_PIN
    const about = { version, source, licences, bytes: archive.bytes }
    return LinuxDesktopDriverSchema.parse({ ...driver.now(), ...about })
  }

  app.get('/api/settings/linux-desktop/driver', paired, view)
  app.post('/api/settings/linux-desktop/driver', paired, async (request, reply) => {
    atComputer(request)
    const { password } = GetLinuxDesktopDriverRequestSchema.parse(request.body)
    const security = deps.security()
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
    driver.fetch()
    return reply.code(202).send(view())
  })
  app.delete('/api/settings/linux-desktop/driver', paired, async (request) => {
    atComputer(request)
    await driver.remove()
    return view()
  })
}
