import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { registerErrorHandlers } from '../../../src/errors.ts'
import { loadBridgeBootstrap } from '../../../src/hermes/bridge/bootstrap.ts'
import { registerBridgeRoutes } from '../../../src/hermes/bridge/routes.ts'
import { KnowledgeAgentApi } from '../../../src/knowledge/agent-api.ts'
import { gitOut, makeVault, type Harness } from '../../knowledge/helpers.ts'

let h: Harness
let app: FastifyInstance
const now = Date.parse('2026-10-07T12:00:00Z')
let bootstrap = ''

const base = {
  pid: 123,
  kanbanTaskId: null,
  isolation: 'in_process',
  pluginVersion: '0.1.0',
  hermes: { version: '0.21.0', codeSha: 'fixture' },
  privateApis: {},
}
async function token(profile: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/bridge/v1/hello',
    headers: { authorization: `Bearer ${bootstrap}` },
    payload: { ...base, profile, incarnation: `inc-${profile}-12345` },
  })
  return (response.json() as { producerToken: string }).producerToken
}
const call = (tok: string, op: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: `/bridge/v1/knowledge/${op}`,
    headers: { authorization: `Bearer ${tok}` },
    payload,
  })

beforeEach(async () => {
  h = await makeVault({ files: { 'seed.md': '# Seed\nhello world\n' } })
  const home = join(h.dir, 'home')
  const bootstrapHash = loadBridgeBootstrap(home)
  bootstrap = readFileSync(join(home, 'bridge.token'), 'utf8').trim()
  app = Fastify()
  registerErrorHandlers(app)
  registerBridgeRoutes(app, {
    db: h.db,
    ingest: { submit: async () => undefined, clearHolds: () => undefined } as never,
    bootstrapHash,
    getCompatibility: () => ({
      fingerprint: 'f',
      tested: true,
      disabled: [],
      matchedHermes: { version: '0.21.0', codeSha: 'fixture' },
    }),
    clock: () => now,
    knowledge: new KnowledgeAgentApi(h.vault, h.db, () => now),
  })
})
afterEach(async () => {
  await app.close()
  await h.cleanup()
})

test('requires a valid producer token', async () => {
  expect((await call('x'.repeat(43), 'search', { query: 'a' })).statusCode).toBe(401)
  expect(
    (await app.inject({ method: 'POST', url: '/bridge/v1/knowledge/list', payload: {} }))
      .statusCode,
  ).toBe(401)
})

test('write, read, list, search and append work; the author is the producer profile, never the body', async () => {
  const tok = await token('builder')
  const created = await call(tok, 'write', {
    path: 'notes/plan.md',
    body: '# Plan\nship the launchpad\n',
    expectedEtag: null,
    agentId: 'impostor',
  })
  expect(created.statusCode).toBe(200)
  const { etag } = created.json() as { etag: string }
  expect(h.events.at(-1)).toMatchObject({ path: 'notes/plan.md', by: { agentId: 'builder' } })
  expect(gitOut(h.vaultDir, 'log', '-1', '--format=%an').trim()).toBe('builder (agent)')

  const read = (await call(tok, 'read', { path: 'notes/plan.md' })).json()
  expect(read).toMatchObject({ title: 'Plan', etag, truncated: false })
  const list = (await call(tok, 'list', { folder: 'notes' })).json() as {
    notes: { path: string }[]
  }
  expect(list.notes.map((n) => n.path)).toEqual(['notes/plan.md'])
  const found = (await call(tok, 'search', { query: 'launchpad' })).json() as { items: unknown[] }
  expect(found.items).toHaveLength(1)

  const appended = await call(tok, 'append', { path: 'notes/plan.md', text: 'and then rest' })
  expect(appended.statusCode).toBe(200)
  const after = (await call(tok, 'read', { path: 'notes/plan.md' })).json() as { body: string }
  expect(after.body).toBe('# Plan\nship the launchpad\nand then rest')
  const fresh = await call(tok, 'append', { path: 'inbox.md', text: 'first' })
  expect(fresh.statusCode).toBe(200)
})

test('an observe-only producer (isolation unknown) can read and search but not write or append', async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/bridge/v1/hello',
    headers: { authorization: `Bearer ${bootstrap}` },
    payload: { ...base, isolation: 'unknown', profile: 'builder', incarnation: 'inc-obs-123456' },
  })
  const tok = (response.json() as { producerToken: string }).producerToken
  expect((await call(tok, 'read', { path: 'seed.md' })).statusCode).toBe(200)
  expect((await call(tok, 'search', { query: 'hello' })).statusCode).toBe(200)
  for (const [op, payload] of [
    ['write', { path: 'x.md', body: 'x', expectedEtag: null }],
    ['append', { path: 'seed.md', text: 'more' }],
  ] as const) {
    const res = await call(tok, op, payload)
    expect(res.statusCode, op).toBe(403)
    expect(res.json().error.code).toBe('observe_only')
  }
  expect(readFileSync(join(h.vault.vault, 'seed.md'), 'utf8')).toBe('# Seed\nhello world\n')
})
