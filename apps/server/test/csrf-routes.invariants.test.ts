import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { startServer } from '../src/start-server.ts'

// Invariant: every mutating route (POST, PUT, PATCH, DELETE) under /api refuses a request that does not come from
// the web client (header x-score-client: web) with 403, before any handler runs. The domain is finite: the registered
// route table of a full fake-mode server, read from Fastify's printed route tree.

interface Route {
  method: string
  path: string
}

/** Rebuilds "METHOD full-path" pairs from Fastify's printRoutes tree (4 characters of prefix per level). */
export function parseRouteTree(text: string): Route[] {
  const stack: string[] = []
  const routes: Route[] = []
  for (const line of text.split('\n')) {
    const match = /^((?:│ {3}| {4})*)(?:├── |└── )(\S+) \(([A-Z, ]+)\)\s*$/.exec(line)
    if (!match) continue
    const depth = match[1]!.length / 4
    stack.length = depth
    stack[depth] = match[2]!
    const path = stack.join('')
    for (const method of match[3]!.split(', ')) routes.push({ method, path })
  }
  return routes
}

let app: FastifyInstance
let server: Awaited<ReturnType<typeof startServer>>
let routes: Route[]

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), 'score-csrf-routes-'))
  const config = loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: home })
  server = await startServer(config, {
    listen: (built) => {
      app = built
      return Promise.resolve()
    },
  })
  routes = parseRouteTree(app.printRoutes({ commonPrefix: false }))
}, 60_000)

afterAll(async () => {
  await server.close()
})

const mutating = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, 'x').replace(/\*/g, 'x')

test('the route table is read (guards against the parser silently finding nothing)', () => {
  expect(routes.length).toBeGreaterThan(150)
  expect(routes.filter((route) => mutating.has(route.method)).length).toBeGreaterThan(80)
})

test('every mutating /api route answers 403 to a request without the web client header', async () => {
  const wrong: string[] = []
  for (const route of routes.filter((r) => mutating.has(r.method) && r.path.startsWith('/api/'))) {
    const response = await app.inject({ method: route.method as 'POST', url: concrete(route.path) })
    if (response.statusCode !== 403)
      wrong.push(`${route.method} ${route.path} -> ${response.statusCode}`)
  }
  expect(wrong).toEqual([])
})

test('every mutating /api route answers 403 to a foreign origin even with the web client header', async () => {
  const wrong: string[] = []
  for (const route of routes.filter((r) => mutating.has(r.method) && r.path.startsWith('/api/'))) {
    const response = await app.inject({
      method: route.method as 'POST',
      url: concrete(route.path),
      headers: { 'x-score-client': 'web', origin: 'https://evil.example' },
    })
    if (response.statusCode !== 403)
      wrong.push(`${route.method} ${route.path} -> ${response.statusCode}`)
  }
  expect(wrong).toEqual([])
})

test('in a local server no mutating route lives outside /api (the guard only covers /api there)', () => {
  const outside = routes
    .filter((r) => mutating.has(r.method) && !r.path.startsWith('/api/'))
    .map((r) => `${r.method} ${r.path}`)
  expect(outside).toEqual([])
})
