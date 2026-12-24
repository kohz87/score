import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { startServer } from '../../src/start-server.ts'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'

// Bug 231: Chat info asked Hermes for the schedules of every agent, so an agent on another engine always read
// "Couldn't load what's assigned". The whole server, since these routes need the orchestrator.

let home: string
let server: Awaited<ReturnType<typeof startServer>>
let headers: Record<string, string>

beforeAll(async () => {
  vi.stubEnv('SCORE_CODING_FAKE_CLI', FAKE_CLI)
  home = mkdtempSync(join(tmpdir(), 'score-assigned-'))
  mkdirSync(join(home, 'ws'))
  server = await startServer(
    loadConfig({
      SCORE_HOME: join(home, 'h'),
      SCORE_MODE: 'fake',
      SCORE_FAKE_SPEED: '100',
      SCORE_FAKE_LOOP: 'false',
      SCORE_FAKE_HERMES: '1',
    }),
    { logger: false, listen: async (app) => void (await app.ready()) },
  )
  const paired = await server.app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: server.pairingToken },
  })
  headers = {
    'x-score-client': 'web',
    cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
  }
}, 60_000)

afterAll(async () => {
  await server.close()
  rmSync(home, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

const assigned = (id: string) =>
  server.app.inject({ method: 'GET', url: `/api/agents/${id}/assigned`, headers })

test('an agent on Codex, which has no schedules, has nothing assigned rather than an error', async () => {
  const added = await server.app.inject({
    method: 'POST',
    url: '/api/coding-agents',
    headers,
    payload: {
      id: 'coder',
      name: 'coder',
      runtime: 'codex',
      workspace: join(home, 'ws'),
      permission: 'read-only',
      acknowledgeReads: true,
      style: { color: '#19C39A', shape: 'hexagon' },
    },
  })
  expect(added.statusCode, added.body).toBe(201)
  const answer = await assigned('coder')
  expect(answer.statusCode, answer.body).toBe(200)
  expect(answer.json()).toEqual({ agentId: 'coder', repeating: [], recipeSteps: [] })
})

test('a Hermes agent’s schedules are still read, and an id nobody has is still refused', async () => {
  const known = await assigned('keeper')
  expect(known.statusCode, known.body).toBe(200)
  const listed = await server.app.inject({
    method: 'GET',
    url: '/api/agents/keeper/routines',
    headers,
  })
  const items = (listed.json() as { items: unknown[] }).items
  expect((known.json() as { repeating: unknown[] }).repeating).toHaveLength(items.length)
  expect((await assigned('nobody')).statusCode).toBeGreaterThanOrEqual(400)
})
