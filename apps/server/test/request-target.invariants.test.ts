import { connect as netConnect, type AddressInfo } from 'node:net'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { buildBridgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { buildGuideApp } from '../src/http/https-guide.ts'
import { startServer } from '../src/start-server.ts'
import { addressOf, routesOf } from './helpers/registered-routes.ts'
import { cleanup, directory, headers, makeApp, pair, tlsEnv } from './remote-helpers.ts'

vi.mock('fastify', async (original) =>
  (await import('./helpers/registered-routes.ts')).recording(await original()),
)

// Invariant: who isn't paired gets nothing from any GET route of remote mode, however the request line names it. The router takes
// "GET http://x/api/system" for /api/system, so a guard that reads the line in another way than the router lets data out. Real
// sockets, because an HTTP client would write the line properly.

let app: FastifyInstance
let close: () => Promise<unknown>
let keep: typeof cleanup

beforeAll(async () => {
  const dir = directory()
  const web = join(dir, 'web')
  mkdirSync(join(web, 'assets'), { recursive: true })
  writeFileSync(join(web, 'index.html'), '<html><div id="root"></div></html>')
  writeFileSync(join(web, 'assets', 'app.js'), 'export {}')
  const server = await startServer(loadConfig({ ...tlsEnv(dir), SCORE_MODE: 'fake' }), {
    ...{ logger: false, webDirectory: web },
    listen: (built) => built.listen({ port: 0, host: '127.0.0.1' }),
    listenBridge: () => Promise.resolve(),
  })
  app = server.app
  close = () => server.close()
  keep = cleanup.splice(0)
}, 60_000)

afterAll(async () => {
  await close()
  for (const one of keep.reverse()) await one()
})

/** The whole answer to one request line, as it came. */
function raw(server: FastifyInstance, line: string, tls: boolean, host: string): Promise<string> {
  const { port } = server.server.address() as AddressInfo
  return new Promise((resolve, reject) => {
    const socket = tls
      ? tlsConnect({ port, host: '127.0.0.1', rejectUnauthorized: false })
      : netConnect({ port, host: '127.0.0.1' })
    let all = ''
    socket.on('error', reject)
    socket.on('data', (chunk: Buffer) => {
      all += chunk.toString('latin1')
      // The stream never ends by itself.
      if (all.includes('text/event-stream')) socket.destroy()
    })
    socket.on('close', () => resolve(all))
    socket.write(`${line} HTTP/1.1\r\nhost: ${host}\r\nconnection: close\r\n\r\n`)
  })
}
const statusOf = (answer: string) => Number(answer.split(' ')[1])
const ask = async (line: string) => statusOf(await raw(app, line, true, headers.host))

/** All that a stranger may have: the app's own page and files, the guide, two small facts, and a shared page by its token. */
const OPEN = ['/', '/*', '/api/health', '/api/session', '/assets/app.js', '/index.html', '/pair']

test('unpaired, every GET route but the public ones is refused, in every form of the request line', async () => {
  const routes = routesOf(app).filter(({ method }) => method === 'GET')
  const paths = routes.map(({ path }) => path)
  expect(paths).toContain('/api/knowledge/files/*')
  expect(paths.length).toBeGreaterThan(100)
  const answered: string[] = []
  const wrong: string[] = []
  for (const route of routes) {
    const { path } = route
    const url = addressOf(route)
    const plain = await ask(`GET ${url}`)
    if (plain < 400) answered.push(path)
    // A token nobody gave, and a file that isn't there yet: the route itself says so.
    else if (plain !== 401 && !path.startsWith('/s/') && !path.startsWith('/setup/'))
      wrong.push(`${path}: ${plain}`)
    for (const before of ['http://x', `https://${headers.host}`, 'HTTP://x', 'x:'])
      for (const method of ['GET', 'HEAD']) {
        const status = await ask(`${method} ${before}${url}`)
        if (status !== 400) wrong.push(`${method} ${before}${url}: ${status}`)
      }
    // Two slashes are no host here: nothing but the app's own page can answer that.
    const double = await raw(app, `GET /${url}`, true, headers.host)
    if (statusOf(double) < 400 && !double.includes('<div id="root">')) wrong.push(`/${url}`)
  }
  expect(wrong).toEqual([])
  expect(answered.sort()).toEqual([...OPEN, '/setup/https'].sort())
}, 120_000)

test('a route outside /api is private until it is named, without anybody remembering it', async () => {
  const later = makeApp()
  later.get('/made-up/:id', async () => ({ secret: true }))
  expect((await later.inject({ url: '/made-up/x', headers })).statusCode).toBe(401)
  const cookie = await pair(later)
  const mine = await later.inject({ url: '/made-up/x', headers: { ...headers, cookie } })
  expect(mine.json()).toEqual({ secret: true })
})

test('no listener of Score takes a request line without a path of its own', async () => {
  const config = loadConfig(tlsEnv(directory()))
  const others = [buildBridgeApp(), buildGuideApp(config)]
  for (const other of others) {
    cleanup.push(() => other.close())
    await other.listen({ port: 0, host: '127.0.0.1' })
  }
  for (const line of [
    'OPTIONS *',
    'GET http://x/',
    'GET http://x/setup/https',
    'POST http://x/mcp',
  ]) {
    expect(await ask(line), line).toBe(400)
    for (const other of others)
      expect(statusOf(await raw(other, line, false, 'localhost')), line).toBe(400)
  }
})
