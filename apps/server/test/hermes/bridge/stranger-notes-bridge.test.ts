import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  markStrangers,
  STRANGERS_SAID,
  strangersReached,
} from '../../../src/domain/connector-sign-in/strangers.ts'
import { defaultJobId } from '../../../src/domain/job-sessions.ts'
import { insertRoom, storeMessage } from '../../../src/domain/rooms.ts'
import { registerErrorHandlers } from '../../../src/errors.ts'
import { loadBridgeBootstrap } from '../../../src/hermes/bridge/bootstrap.ts'
import { registerBridgeRoutes } from '../../../src/hermes/bridge/routes.ts'
import { KnowledgeAgentApi } from '../../../src/knowledge/agent-api.ts'
import { makeVault, type Harness } from '../../knowledge/helpers.ts'

// An agent on Hermes reads and writes notes through the bridge. It names no run: what counts is its open turns.

let h: Harness
let app: FastifyInstance
let token = ''

beforeEach(async () => {
  h = await makeVault({
    files: { 'plain.md': 'nothing here\n', 'mail.md': 'a mail said launch\n' },
  })
  const home = join(h.dir, 'home')
  const bootstrapHash = loadBridgeBootstrap(home)
  app = Fastify()
  registerErrorHandlers(app)
  const hermes = { version: '0.21.0', codeSha: 'fixture' }
  registerBridgeRoutes(app, {
    ...{ db: h.db, bootstrapHash, clock: () => Date.parse('2026-10-07T12:00:00Z') },
    ingest: { submit: async () => undefined, clearHolds: () => undefined } as never,
    getCompatibility: () => ({
      ...{ fingerprint: 'f', tested: true, disabled: [], matchedHermes: hermes },
    }),
    knowledge: new KnowledgeAgentApi(h.vault, h.db),
  })
  const hello = await app.inject({
    ...{ method: 'POST', url: '/bridge/v1/hello' },
    headers: { authorization: `Bearer ${readFileSync(join(home, 'bridge.token'), 'utf8').trim()}` },
    payload: {
      ...{ pid: 123, kanbanTaskId: null, isolation: 'in_process', pluginVersion: '0.1.0', hermes },
      ...{ privateApis: {}, profile: 'builder', incarnation: 'inc-builder-12345' },
    },
  })
  token = (hello.json() as { producerToken: string }).producerToken
  // One open turn of the agent, in a job of its own.
  const at = '2026-10-07T12:00:00.000Z'
  h.db.tx((sqlite) => {
    insertRoom(sqlite, { id: 'r', name: 'r', kind: 'room', leadAgentId: 'builder', members: ['builder'] }, at) // prettier-ignore
    const jobId = defaultJobId(sqlite, 'r')!
    const message = {
      ...{ id: 'm', roomId: 'r', jobId, to: [], refs: [], streaming: false, createdAt: at },
      ...{ author: { kind: 'you' as const }, parts: [{ kind: 'text' as const, text: 'go' }] },
    }
    storeMessage(sqlite, message, at)
    sqlite
      .prepare(
        `INSERT INTO message_runs (message_id, room_id, job_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at)
         VALUES ('reply', 'r', ?, 'builder', 'm', 0, 'turn', 'm', 'go', '["builder"]', 'active', ?)`,
      )
      .run(jobId, at)
  })
})
afterEach(async () => {
  await app.close()
  await h.cleanup()
})

const call = async (op: string, payload: object) => {
  const answer = await app.inject({
    ...{ method: 'POST', url: `/bridge/v1/knowledge/${op}`, payload },
    headers: { authorization: `Bearer ${token}` },
  })
  return { status: answer.statusCode, body: answer.body }
}

test('through the bridge too: such words go into no memory, and mark the note they go into', async () => {
  expect(strangersReached(h.db.sqlite, { agentId: 'builder' })).toBe(false)
  expect((await call('read', { path: 'plain.md' })).body).not.toContain(STRANGERS_SAID)
  // RT.U2-13: nobody writes there from outside, strangers or not.
  expect((await call('write', { path: 'Memory/builder/a.md', body: 'x', expectedEtag: null })).status).toBe(409) // prettier-ignore

  expect((await call('write', { path: 'tagged.md', body: 'x', expectedEtag: null })).status).toBe(200) // prettier-ignore

  h.db.tx((sqlite) => markStrangers(sqlite, { kind: 'note', id: 'mail.md' }))
  expect((await call('search', { query: 'launch' })).body).toContain(STRANGERS_SAID)
  expect((await call('read', { path: 'mail.md' })).body).toContain(STRANGERS_SAID)
  expect(strangersReached(h.db.sqlite, { agentId: 'builder' })).toBe(true)

  for (const path of ['Memory/builder/b.md', 'memory/b.md']) {
    const write = await call('write', { path, body: 'x', expectedEtag: null })
    expect([403, 409]).toContain(write.status)
    expect([403, 404]).toContain((await call('append', { path, text: 'x' })).status)
  }
  // A tag is a word too.
  const tag = { add: ['launch'], remove: [] }
  expect([403, 404]).toContain((await call('tag', { path: 'Memory/builder/a.md', ...tag })).status)
  expect((await call('tag', { path: 'tagged.md', ...tag })).status).toBe(200)
  expect((await call('append', { path: 'plain.md', text: 'and launch' })).status).toBe(200)
  expect((await call('write', { path: 'new.md', body: 'launch', expectedEtag: null })).status).toBe(200) // prettier-ignore
  for (const path of ['plain.md', 'new.md', 'tagged.md'])
    expect((await call('read', { path })).body).toContain(STRANGERS_SAID)
})
