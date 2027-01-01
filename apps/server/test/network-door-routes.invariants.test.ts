import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { originAt } from '../src/network-door/settings.ts'
import { startServer } from '../src/start-server.ts'
import { addressOf, routesOf as table } from './helpers/registered-routes.ts'
import type { Route } from './helpers/route-tree.ts'
import { HOOK_PATH } from '../src/auth/remote.ts'
import {
  ask,
  cleanup,
  HOME,
  NAMED,
  pairAt,
  raw,
  scoreWithDoor,
  web,
} from './network-door-helpers.ts'
import { directory, origin, tlsEnv } from './remote-helpers.ts'

vi.mock('fastify', async (original) =>
  (await import('./helpers/registered-routes.ts')).recording(await original()),
)

// Invariant (decision 280): every registered route answers a stranger at the network door as remote mode answers one, or more
// strictly. The routes are read from the running servers, so a new one is in it by itself.

let door: Awaited<ReturnType<typeof scoreWithDoor>>
let remote: Awaited<ReturnType<typeof startServer>>
let routes: Route[]
let keep: typeof cleanup

const mutating = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
/** Only in remote mode's own port: its setup guide, which the door has on plain HTTP. */
const GUIDE = /^\/setup\/https/

beforeAll(async () => {
  door = await scoreWithDoor([HOME])
  remote = await startServer(loadConfig({ ...tlsEnv(directory()), SCORE_MODE: 'fake' }), {
    logger: false,
    webDirectory: `${door.home}/../web`,
    listen: async (app) => void (await app.ready()),
    listenBridge: () => Promise.resolve(),
  })
  // These two serve every test of this file.
  keep = cleanup.splice(0)
  const all = new Map(
    [...table(door.app), ...table(remote.app)].map((one) => [`${one.method} ${one.path}`, one]),
  )
  routes = [...all.values()].filter(({ path }) => !GUIDE.test(path))
}, 60_000)

afterAll(async () => {
  await remote.close()
  for (const close of keep.reverse()) await close()
})

/** The same request at the door and in remote mode, each with its own host and, where `origin` says so, its own origin. */
async function both(route: Route, origins: 'own' | 'none' | 'foreign', host?: string) {
  const url = addressOf(route)
  const own = (mine: string): Record<string, string> =>
    origins === 'none' ? {} : { origin: origins === 'own' ? mine : 'https://evil.example' }
  const common = {
    'x-score-client': 'web',
    'x-forwarded-for': '127.0.0.1',
    'x-forwarded-host': 'localhost',
  }
  const here = await ask(HOME, door.port, url, {
    method: route.method,
    headers: { ...common, ...own(originAt(HOME, door.port)), ...(host ? { host } : {}) },
  })
  const there = await remote.app.inject({
    ...{ method: route.method as 'GET', url },
    headers: { ...common, ...own(origin), host: host ?? new URL(origin).host },
  })
  return { door: here.status, remote: there.statusCode, answer: here }
}

test('the route tables are read', () => {
  expect(routes.length).toBeGreaterThan(200)
  expect(routes.some(({ path }) => path.startsWith('/hooks/'))).toBe(true)
})

test('a stranger gets the same answer at every route as in remote mode, and nowhere more', async () => {
  const wrong: string[] = []
  let refused = 0
  for (const route of routes) {
    const { door: here, remote: there, answer } = await both(route, 'own')
    const name = `${route.method} ${route.path}: door ${here}, remote ${there}`
    // Shared pages and calls from outside apps are open in remote mode, and aren't here.
    const stricter = route.path.startsWith('/hooks/') || route.path.startsWith('/s/')
    // A passkey needs a name, and this address is a number (at a ts.net name it works, see network-door.test.ts).
    const passkey = route.path === '/api/session/passkey/authentication-options' && here === 409
    if (stricter ? here !== 401 : here !== there && !passkey) wrong.push(name)
    if (here === 401) refused += 1
    if (answer.headers['cache-control'] !== 'no-store') wrong.push(`${name}: may be kept`)
  }
  expect(wrong).toEqual([])
  expect(refused).toBeGreaterThan(200)
}, 60_000)

test('a stranger gets nothing from any GET route, however the request line names it', async () => {
  const host = `${HOME}:${door.port}`
  const status = async (line: string, plain = false) => {
    const text = `${line} HTTP/1.1\r\nhost: ${host}\r\nconnection: close\r\n\r\n`
    return Number((await raw(HOME, door.port, text, plain)).split(' ')[1])
  }
  const open: string[] = []
  const wrong: string[] = []
  const gets = table(door.app).filter(({ method }) => method === 'GET')
  expect(gets.length).toBeGreaterThan(100)
  for (const { path } of gets) {
    const url = addressOf({ method: 'GET', path })
    const usual = await status(`GET ${url}`)
    if (usual < 400) open.push(path)
    else if (usual !== 401) wrong.push(`${path}: ${usual}`)
    for (const before of ['http://x', `https://${host}`]) {
      const named = await status(`GET ${before}${url}`)
      if (named !== 400) wrong.push(`${before}${url}: ${named}`)
    }
  }
  for (const line of ['OPTIONS *', 'GET http://x/', 'GET http://x/setup/https/score-ca.crt'])
    for (const plain of [false, true])
      if ((await status(line, plain)) !== 400) wrong.push(`${line}, plain ${plain}`)
  expect(wrong).toEqual([])
  const files = ['/assets/app.js', '/index.html']
  expect(open.sort()).toEqual(['/', '/*', '/api/health', '/api/session', ...files, '/pair'].sort())
}, 120_000)

test('a foreign or missing origin is refused at every route that changes something, as in remote mode', async () => {
  const wrong: string[] = []
  for (const route of routes.filter(({ method }) => mutating.has(method)))
    for (const origins of ['none', 'foreign'] as const) {
      const { door: here, remote: there } = await both(route, origins)
      const open = HOOK_PATH.test(addressOf(route)) || route.path.startsWith('/hooks/')
      // Without a pairing 401 comes first; the two public ones show the 403.
      if (open ? ![401, 403].includes(here) : here !== there)
        wrong.push(`${route.method} ${route.path} ${origins}: door ${here}, remote ${there}`)
    }
  expect(wrong).toEqual([])
  const pairing = { method: 'POST', path: '/api/session/pair' }
  expect((await both(pairing, 'none')).door).toBe(403)
  expect((await both(pairing, 'foreign')).door).toBe(403)
}, 60_000)

test('no route at all answers to another host, this computer’s own names included', async () => {
  const wrong: string[] = []
  const names = [
    'localhost',
    '127.0.0.1',
    `127.0.0.1:${door.port}`,
    `localhost:${door.port}`,
    `${HOME}:1`,
    HOME,
  ]
  for (const [index, route] of routes.entries()) {
    const host = names[index % names.length]!
    const { door: here } = await both(route, 'own', host)
    if (here !== 403) wrong.push(`${route.method} ${route.path} as ${host}: ${here}`)
  }
  expect(wrong).toEqual([])
}, 60_000)

test('a paired browser changes nothing from a foreign or missing origin, at any route', async () => {
  const cookie = await pairAt(door.app, HOME, door.port)
  const wrong: string[] = []
  for (const { method, path } of routes.filter((one) => mutating.has(one.method)))
    for (const origin of [undefined, 'http://127.0.0.1:8740', `http://${HOME}:${door.port}`]) {
      const headers = { cookie, 'x-score-client': 'web', ...(origin ? { origin } : {}) }
      const { status } = await ask(HOME, door.port, addressOf({ method: 'GET', path }), {
        method,
        headers,
      })
      // 404: not at this address, whoever asks.
      if (status !== 403 && !(status === 404 && /^\/(hooks|api\/terminal)\//.test(path)))
        wrong.push(`${method} ${path} from ${origin}: ${status}`)
    }
  expect(wrong).toEqual([])
}, 60_000)

test('hooks and the terminal aren’t there for a paired browser either, however they are spelled', async () => {
  const cookie = await pairAt(door.app, HOME, door.port)
  const headers = { ...web(HOME, door.port), cookie }
  const missing = routes.filter(({ path }) => /^\/(hooks|api\/terminal)(\/|$)/.test(path))
  expect(missing.length).toBeGreaterThan(1)
  for (const { method, path } of missing)
    for (const url of [
      addressOf({ method: 'GET', path }),
      addressOf({ method: 'GET', path }).replace('h', '%68').replace('/te', '/%74e'),
    ])
      expect((await ask(HOME, door.port, url, { method, headers })).status, url).toBe(404)
}, 60_000)

test('phones are looked after at a home address, never at the ts.net name, however it is spelled', async () => {
  const both = await scoreWithDoor([HOME, NAMED])
  const at = async (host: string) => ({
    ...web(host, both.port),
    cookie: await pairAt(both.app, host, both.port),
  })
  const phones = table(both.app).filter(({ path }) => path.startsWith('/api/settings/devices'))
  expect(phones.length).toBeGreaterThan(1)
  const named = await at(NAMED)
  for (const { method, path } of phones)
    for (const url of [
      addressOf({ method: 'GET', path }),
      addressOf({ method: 'GET', path }).replace('devices', '%64evices'),
    ])
      expect((await ask(NAMED, both.port, url, { method, headers: named })).status, url).toBe(403)

  const headers = await at(HOME)
  const url = '/api/settings/devices'
  expect((await ask(HOME, both.port, url, { headers })).status).toBe(200)
  expect((await ask(HOME, both.port, url, { headers: web(HOME, both.port) })).status).toBe(401)
  // Whoever lets a phone in there still needs the security password.
  const link = { method: 'POST', headers, body: { password: 'made-up' } }
  const answer = await ask(HOME, both.port, `${url}/link`, link)
  expect(answer.status).toBeGreaterThanOrEqual(400)
  expect(answer.body).not.toContain('secret')
}, 60_000)
