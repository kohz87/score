import { connect as netConnect } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import { expect, test, vi } from 'vitest'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { readCertificate, type DoorCertificate } from '../src/network-door/certificate.ts'
import { openDoorAt } from '../src/network-door/listener.ts'
import { originAt } from '../src/network-door/settings.ts'
import { STRANGER_LIMITS, type StrangerLimits } from '../src/network-door/strangers.ts'
import {
  ask,
  certify,
  cleanup,
  folder,
  freePort,
  HOME,
  LOOPBACK,
  pairAt,
} from './network-door-helpers.ts'

// Who only holds connections of the network door keeps nobody else out of it (decision 280, threats/network-door.md).

async function door(limits: Partial<StrangerLimits> = {}) {
  const home = folder()
  certify(home, HOME)
  const port = await freePort()
  const app = buildApp({
    config: loadConfig({ SCORE_HOME: home, SCORE_MODE: 'fake' }),
    logger: false,
  })
  await app.ready()
  const listener = await openDoorAt({
    ...{ app, home, host: HOME, address: LOOPBACK[HOME]!, port, origin: originAt(HOME, port) },
    certificate: readCertificate(home, HOME, Date.now()) as DoorCertificate,
    ownAuthority: true,
    onError: () => undefined,
    limits: { ...STRANGER_LIMITS, ...limits },
  })
  cleanup.push(
    () => app.close(),
    () => listener.close(),
  )
  const host = `${HOME}:${port}`
  /** A connection after its handshake, which says `text` and no more. `from` is another computer. */
  const hold = async (text = '', from = '127.0.0.1') => {
    const raw = netConnect({ host: LOOPBACK[HOME]!, port, localAddress: from })
    raw.on('error', () => undefined)
    const socket = tlsConnect({ socket: raw, rejectUnauthorized: false })
    cleanup.push(() => void socket.destroy())
    socket.on('error', () => undefined)
    await new Promise<void>((resolve) => socket.once('secureConnect', resolve))
    if (text) socket.write(text)
    return socket
  }
  return { app, port, host, hold }
}
const get = (host: string, cookie = '', path = '/api/system') =>
  `GET ${path} HTTP/1.1\r\nhost: ${host}\r\ncookie: ${cookie}\r\n\r\n`
const ended = (sockets: TLSSocket[]) => sockets.filter((one) => one.destroyed).length
const afterMs = async (socket: TLSSocket, from = performance.now()) => {
  await vi.waitFor(() => expect(socket.destroyed).toBe(true), { timeout: 5_000, interval: 10 })
  return performance.now() - from
}

test('one computer that holds all it can keeps neither a paired browser nor a new one out', async () => {
  const { app, port, host, hold } = await door()
  const cookie = await pairAt(app, HOME, port)
  // Paired browsers behind the same address: more connections than strangers get there.
  const mine: TLSSocket[] = []
  for (let i = 0; i < STRANGER_LIMITS.each + 6; i++) {
    const socket = await hold(get(host, cookie))
    await new Promise((resolve) => socket.once('data', resolve))
    mine.push(socket)
  }
  const held: TLSSocket[] = []
  const body = `POST /api/session/pair HTTP/1.1\r\nhost: ${host}\r\norigin: https://${host}\r\nx-score-client: web\r\ncontent-type: application/json\r\ncontent-length: 500\r\n\r\n{`
  for (let i = 0; i < 300; i++) held.push(await hold(i % 2 ? body : ''))
  await vi.waitFor(() => expect(ended(held)).toBe(300 - STRANGER_LIMITS.each))
  expect(ended(mine)).toBe(0)
  expect((await ask(HOME, port, '/api/system', { headers: { cookie } })).status).toBe(200)
  await pairAt(app, HOME, port)
}, 60_000)

test('many computers together have half of the places', async () => {
  const { app, port, hold } = await door({ each: 4, all: 10 })
  const held: TLSSocket[] = []
  for (let i = 0; i < 24; i++) held.push(await hold('', `127.0.1.${1 + (i % 8)}`))
  await vi.waitFor(() => expect(ended(held)).toBe(14))
  await pairAt(app, HOME, port)
  expect(STRANGER_LIMITS.all).toBe(128)
})

test('a stranger has a short time: after the handshake, for a head, for a body, between requests', async () => {
  const { host, hold } = await door({ idleMs: 700, bodyMs: 250 })
  const head = `POST /api/session/pair HTTP/1.1\r\nhost: ${host}\r\n`
  expect(await afterMs(await hold())).toBeLessThan(2_000)
  // A byte now and then doesn't buy more of it.
  const slow = await hold(head)
  const drip = setInterval(() => slow.write('x'), 50)
  cleanup.push(() => clearInterval(drip))
  expect(await afterMs(slow)).toBeLessThan(2_000)
  const body = `${head}origin: https://${host}\r\nx-score-client: web\r\ncontent-type: application/json\r\ncontent-length: 90\r\n\r\n{`
  expect(await afterMs(await hold(body))).toBeLessThan(650)
  const again = await hold(get(host, '', '/api/health'))
  await new Promise((resolve) => again.once('data', resolve))
  const waited = await afterMs(again)
  expect(waited).toBeGreaterThan(450)
  expect(waited).toBeLessThan(2_000)
})

test('a paired browser’s quiet connection and its stream stay', async () => {
  const { app, port, host, hold } = await door({ idleMs: 300, bodyMs: 150, answerMs: 300 })
  const cookie = await pairAt(app, HOME, port)
  const quiet = await hold(get(host, cookie))
  const stream = await hold(get(host, cookie, '/api/stream'))
  await new Promise((resolve) => setTimeout(resolve, 900))
  expect([quiet.destroyed, stream.destroyed]).toEqual([false, false])
})

test('plain HTTP is held no longer either', async () => {
  const { port } = await door({ idleMs: 300 })
  const socket = netConnect({ host: LOOPBACK[HOME]!, port })
  cleanup.push(() => void socket.destroy())
  socket.on('error', () => undefined)
  socket.write('GET / HTTP/1.1\r\n')
  await vi.waitFor(() => expect(socket.destroyed).toBe(true), { timeout: 3_000 })
})
