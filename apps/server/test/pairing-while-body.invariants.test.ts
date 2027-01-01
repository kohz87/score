import { mkdirSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { connect } from 'node:tls'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { startServer } from '../src/start-server.ts'
import { addressOf, routesOf } from './helpers/registered-routes.ts'
import type { Route } from './helpers/route-tree.ts'
import { cleanup, directory, headers, tlsEnv } from './remote-helpers.ts'

vi.mock('fastify', async (original) =>
  (await import('./helpers/registered-routes.ts')).recording(await original()),
)

// Invariant: a browser that is removed while it still sends its request changes nothing, at any route. A body can take minutes, so
// being paired when the request began is not enough. The routes are read from the running server, so a new one is in it by itself.

let app: FastifyInstance
let close: () => Promise<unknown>
let keep: typeof cleanup
let routes: Route[]

beforeAll(async () => {
  const dir = directory()
  const web = join(dir, 'web')
  mkdirSync(web)
  writeFileSync(join(web, 'index.html'), '<html></html>')
  const server = await startServer(loadConfig({ ...tlsEnv(dir), SCORE_MODE: 'fake' }), {
    ...{ logger: false, webDirectory: web },
    listen: (built) => built.listen({ port: 0, host: '127.0.0.1' }),
    listenBridge: () => Promise.resolve(),
  })
  app = server.app
  close = () => server.close()
  keep = cleanup.splice(0)
  const writing = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
  routes = routesOf(app).filter(({ method }) => writing.has(method))
}, 60_000)

afterAll(async () => {
  await close()
  for (const one of keep.reverse()) await one()
})

/** Sends all but the last byte, lets `between` happen once the server took the request, and gives back the status. */
async function inTwoParts(route: Route, type: string, body: string, between: (id: string) => void) {
  const id = app.pairing.createSession('192.0.2.1')
  const taken = vi.spyOn(app.pairing, 'touch')
  const { port } = app.server.address() as AddressInfo
  const socket = connect({ port, host: '127.0.0.1', rejectUnauthorized: false })
  let all = ''
  socket.on('data', (chunk: Buffer) => (all += chunk.toString('latin1')))
  const ended = new Promise((resolve) => socket.on('close', resolve))
  socket.on('error', () => undefined)
  const head = {
    ...headers,
    ...{ cookie: `score_session=${id}`, 'content-type': type, connection: 'close' },
    'content-length': String(body.length),
  }
  const lines = Object.entries(head).map(([name, value]) => `${name}: ${value}\r\n`)
  socket.write(
    `${route.method} ${addressOf(route)} HTTP/1.1\r\n${lines.join('')}\r\n${body.slice(0, -1)}`,
  )
  await vi.waitFor(() => expect(taken).toHaveBeenCalled(), { interval: 2 })
  // The rest of what is asked before the body.
  await new Promise((resolve) => setTimeout(resolve, 2))
  taken.mockRestore()
  between(id)
  socket.write(body.slice(-1))
  await ended
  return Number(all.split(' ')[1])
}
const remove = (id: string) => app.pairing.revoke(`score_session=${id}`)

/** They ask for no pairing: the ways to sign in, and a trigger's call, which is signed. */
const OPEN = [
  'POST /api/session/pair',
  'POST /api/session/passkey/authentication',
  'POST /api/session/passkey/authentication-options',
  'POST /hooks/:triggerId',
]

test('a browser removed before its last byte is refused at every route that changes something', async () => {
  const names = routes.map(({ method, path }) => `${method} ${path}`)
  expect(names.length).toBeGreaterThan(200)
  for (const one of [...OPEN, 'PUT /api/knowledge/files/*', 'DELETE /api/knowledge/notes/*'])
    expect(names).toContain(one)
  const wrong: string[] = []
  for (const [index, route] of routes.entries()) {
    if (OPEN.includes(names[index]!)) continue
    const status = await inTwoParts(route, 'application/json', '{}', remove)
    if (status !== 401) wrong.push(`${names[index]}: ${status}`)
  }
  expect(wrong).toEqual([])
}, 120_000)

test('an upload is kept when the browser stays, and not when it was removed', async () => {
  const route = { method: 'POST', path: '/api/media' }
  const body = `--b\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\ncontent-type: text/plain\r\n\r\nmade up\r\n--b--\r\n`
  const type = 'multipart/form-data; boundary=b'
  const store = vi.spyOn(app.media!, 'store')
  expect(await inTwoParts(route, type, body, remove)).toBe(401)
  expect(store).not.toHaveBeenCalled()
  expect(await inTwoParts(route, type, body, () => undefined)).toBe(201)
  expect(store).toHaveBeenCalledOnce()
})
