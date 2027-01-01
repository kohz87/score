import { createServer } from 'node:https'
import type { FastifyInstance } from 'fastify'
import { enterThroughDoor } from '../auth/door-passage.ts'
import { listenDual } from '../dual-listener.ts'
import { buildDoorGuide } from '../http/https-guide.ts'
import type { DoorCertificate } from './certificate.ts'
import { watchStrangers, type StrangerLimits } from './strangers.ts'

/** Connections at one address of the door, in all. Strangers can have half of them (`strangers.ts`). */
const MOST = 256

export interface DoorListener {
  renew(certificate: DoorCertificate): void
  close(): Promise<void>
}

/**
 * One address of the door: HTTPS for the app, and for plain HTTP a page that says where to go. Every request is marked with the
 * door it came through before the app sees it; a program that wants another protocol (an upgrade) gets a plain answer.
 */
export async function openDoorAt(options: {
  /** One address of this computer. */
  address: string
  port: number
  origin: string
  certificate: DoorCertificate
  app: FastifyInstance
  /** Score's home; with `ownAuthority` the public file of its certificate authority is offered from there. */
  home: string
  ownAuthority: boolean
  onError(this: void, error: unknown): void
  /** For the tests, which can't wait as long. */
  limits?: StrangerLimits
}): Promise<DoorListener> {
  const { address, port, origin, certificate, app, home, ownAuthority, onError } = options
  const strangers = watchStrangers((request, ended) => {
    const session = app.pairing.pairedSession(request.headers.cookie)
    return session === undefined ? undefined : app.pairing.onRevoked(session, ended)
  }, options.limits)
  const server = createServer(
    {
      ...{ cert: certificate.cert, key: certificate.key, minVersion: 'TLSv1.2' },
      // Like Fastify's own server: a large upload may take its time, its head may not.
      ...{ requestTimeout: 0, headersTimeout: 60_000, keepAliveTimeout: 72_000 },
    },
    (request, response) => {
      enterThroughDoor(request, origin)
      strangers.asks(request, response)
      app.routing(request, response)
    },
  )
  const guide = buildDoorGuide({ home, origin, ownAuthority })
  const end = async () => {
    // It never listened itself, so this only ends its watch over times.
    server.close()
    await guide.close()
  }
  try {
    const secure = { ready: () => app.ready(), server }
    const { server: listener, destroyConnections } = await listenDual(secure, guide, {
      ...{ host: address, port },
    })
    listener.maxConnections = MOST
    listener.on('connection', strangers.enter)
    // One connection that couldn't be taken (no more files may be opened) must not end Score.
    listener.on('error', onError)
    return {
      renew: ({ cert, key }) => server.setSecureContext({ cert, key, minVersion: 'TLSv1.2' }),
      async close() {
        const closed = new Promise<void>((resolve) => listener.close(() => resolve()))
        destroyConnections()
        await end()
        await closed
      },
    }
  } catch (error) {
    await end()
    throw error
  }
}
