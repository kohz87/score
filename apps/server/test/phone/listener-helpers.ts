import { createServer } from 'node:http'
import { connect as connectTcp, type Socket } from 'node:net'
import { connect, type ConnectionOptions } from 'node:tls'
import { afterEach } from 'vitest'
import { newIdentity } from '../../src/phone/certificate.ts'
import { DOOR_LIMITS, Gate, type GateLimits } from '../../src/phone/gate.ts'
import { keyHash, spkiOf } from '../../src/phone/keys.ts'
import { hangUp } from '../../src/phone/linking.ts'
import { listen, type Listener, type ListenerOptions } from '../../src/phone/listener.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { X509Certificate } from 'node:crypto'

// A door without the rest of Score: what gets through to HTTP is written down.

const open: Listener[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})
export const WIDE: GateLimits = { ...DOOR_LIMITS, burst: 1e6, burstEach: 1e6, underEach: 1e3, under: 1e3 } // prettier-ignore

export async function madeUpDoor(
  phones: readonly MadeUpPhone[],
  options: Partial<ListenerOptions> & { limits?: GateLimits } = {},
) {
  const identity = newIdentity()
  /** Everything that any code of Score has read of anybody. */
  const read: string[] = []
  const known = new Map(phones.map((phone, n) => [keyHash(phone.tls.spki), `phone-${n}`]))
  let strangers = 0
  const http = createServer(
    { headersTimeout: 1000, requestTimeout: 1500, connectionsCheckingInterval: 100 },
    (request, response) => {
      // prettier-ignore
      read.push(`${request.method} ${request.url} ${request.headers.host ?? ''}`)
      request.resume()
      response.end(listener.guestOf(request.socket)?.id)
    },
  )
  hangUp(http)
  const listener = await listen({
    ...{ host: '127.0.0.1', port: 0, identity, http },
    gate: new Gate(options.limits ?? DOOR_LIMITS, Date.now),
    ...{ handshakeMs: 1000, most: 200, mostEach: 4 },
    admit: (spki) => known.get(keyHash(spki)) ?? null,
    onStranger: () => (strangers += 1),
    ...options,
  })
  open.push(listener)
  const key = keyHash(spkiOf(new X509Certificate(identity.certificate).publicKey)!)
  for (const phone of phones) phone.door = { port: listener.port, key }
  return { listener, read, known, key, port: listener.port, strangers: () => strangers }
}

/** Connects and says `words`; answers everything that came back until the other side ended it, and how that was. */
export function speak(port: number, words: string, options: ConnectionOptions = {}) {
  return new Promise<{ said: string; error: string | null; ms: number }>((resolve) => {
    const from = Date.now()
    const parts: Buffer[] = []
    let error: string | null = null
    const socket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false, ...options })
    socket.on('secureConnect', () => socket.write(words))
    socket.on('data', (part) => void parts.push(part))
    socket.on('error', (problem) => (error = problem.message))
    socket.on('close', () =>
      resolve({ said: Buffer.concat(parts).toString('latin1'), error, ms: Date.now() - from }),
    )
  })
}
/** The same without TLS. */
export function speakPlain(port: number, words: string | Buffer | null) {
  return new Promise<{ said: string; ms: number; socket: Socket }>((resolve) => {
    const from = Date.now()
    const parts: Buffer[] = []
    const socket = connectTcp({ host: '127.0.0.1', port })
    socket.on('connect', () => words !== null && socket.write(words))
    socket.on('data', (part) => void parts.push(part))
    socket.on('error', () => undefined)
    socket.on('close', () =>
      resolve({ said: Buffer.concat(parts).toString('latin1'), ms: Date.now() - from, socket }),
    )
  })
}
export const HELLO = 'GET /app/v1/hello HTTP/1.1\r\nHost: score\r\n\r\n'
