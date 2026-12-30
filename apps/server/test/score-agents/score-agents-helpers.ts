import type { AgentDetail, AgentSummary } from '@score/contract'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect } from 'vitest'
import { SecurityPassword } from '../../src/auth/security-password.ts'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { providerRef } from '../../src/domain/model-provider-ref.ts'
import { scoreAgentDetails } from '../../src/domain/score-agents/detail.ts'
import { ensureTeamRoom, teamRoomId } from '../../src/domain/team-room.ts'
import { enginePort, type EnginePort, type ScoreEngine } from '../../src/engines/registry.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import { registerAgentEngineRoutes } from '../../src/http/agent-engine.ts'
import { registerScoreAgentRoutes } from '../../src/http/score-agents.ts'
import type { LocalOffer } from '../../src/runtimes/score/sandbox/local-unit.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { blankNote } from '../../src/runtimes/score/blank-note.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { CodingRuntime } from '../../src/runtimes/coding/service.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { recordingScore } from '../engines/engines-helpers.ts'
import { setup } from '../hermes/live/gateway/helpers.ts'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'

// A whole server with all three engines: a fake Hermes whose raw port writes its calls down, Codex through the fake CLI, and
// a stand-in for Score's own engine whose agents are the stored ones (RT.R2-12 wires the real one).

export const style = { color: '#19C39A', shape: 'hexagon' as const }
export const model = { providerId: 'example', model: 'example-large' }

export interface World {
  env: ReturnType<typeof setup>
  app: FastifyInstance
  port: EnginePort
  /** The Hermes behind it, for a test that breaks it. */
  fake: FakePort
  cookie: string
  /** A folder a Codex agent may work in: outside Score's home. */
  workspace: string
  /** Names of the methods called on the raw Hermes port. */
  hermesCalls: string[]
  /** Only in a suite with Knowledge. */
  vault: KnowledgeVault | undefined
  removed: string[]
  /** Whose screens were ended, in order. */
  ended: string[]
  request: (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: object,
    key?: string,
  ) => Promise<LightMyRequestResponse>
}
/** What the test of this computer said, for each network setting. */
export const offers: Record<'on' | 'off', LocalOffer> & { desktop: string | null } = {
  on: { ready: true, note: null },
  off: { ready: true, note: null },
  desktop: null,
}
export const PASSWORD = 'made-up password'
export let world: World
let coding: CodingRuntime
let fake: FakePort

export function addProvider(id: string, label = id, removed = false): void {
  const at = '2026-12-22T00:00:00.000Z'
  world.env.db.sqlite
    .prepare(
      `INSERT INTO model_providers (id, kind, label, base_url, origin, pricing, created_at, updated_at, removed_at)
       VALUES (?, 'openai-compatible', ?, 'https://models.example', 'https://models.example', 'none', ?, ?, ?)`,
    )
    .run(id, label, at, at, removed ? at : null)
}

export function scoreAgentsSuite({ knowledge = false } = {}): void {
  beforeEach(async () => {
    const env = setup()
    const workspace = mkdtempSync(join(tmpdir(), 'score-agents-ws-'))
    fake = new FakePort(1, { db: env.db }, false)
    const hermesCalls: string[] = []
    const raw = new Proxy(fake, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          hermesCalls.push(String(property))
          return (value as (...args: unknown[]) => unknown).apply(target, args)
        }
      },
    }) as HermesPort
    coding = new CodingRuntime({
      db: env.db,
      ingest: env.ingest,
      locator: new CliLocator({ fakeCli: FAKE_CLI, cacheMs: 600_000 }),
      home: env.home,
      policy: defaultRootPolicy([env.home]),
    })
    const { sqlite } = env.db
    const agents = () =>
      Promise.resolve(scoreAgentDetails(sqlite, (id) => providerRef(sqlite, id)?.label ?? null))
    const { score } = recordingScore([], {
      agents,
      workspaceOf: () => null,
    } as Partial<ScoreEngine>)
    const port = enginePort({ port: raw, db: env.db, coding, score })
    const vault = knowledge
      ? new KnowledgeVault({
          ...{ vault: join(workspace, 'vault'), stateDir: join(env.home, 'knowledge') },
          ...{ db: env.db, watch: false, blank: blankNote, emit: () => undefined },
          write: (apply) =>
            env.ingest.submit({
              ...{ source: 'knowledge', identity: randomUUID() },
              apply: ({ sqlite }) => apply(sqlite),
            }),
        })
      : undefined
    await vault?.start()
    const app = buildApp({
      ...(vault && { knowledge: vault }),
      config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: env.home }),
      logger: false,
      db: env.db,
      ingest: env.ingest,
      port,
      coding,
    })
    const removed: string[] = []
    const ended: string[] = []
    const endScreen = (id: string) => void ended.push(id)
    const security = new SecurityPassword(env.home)
    await security.set(PASSWORD, undefined)
    registerScoreAgentRoutes(app, {
      db: env.db,
      ingest: env.ingest,
      port,
      onRemoved: (id) => removed.push(id),
      security: () => security,
      policy: defaultRootPolicy([env.home]),
      workspaceBase: () => join(workspace, 'agents'),
      localOffer: (network) => offers[network ? 'on' : 'off'],
      endScreen,
      noDesktop: () => offers.desktop,
    })
    registerAgentEngineRoutes(app, {
      ...{ db: env.db, ingest: env.ingest, port, endScreen },
      security: () => security,
      policy: defaultRootPolicy([env.home]),
      workspaceBase: () => join(workspace, 'agents'),
    })
    const paired = await app.inject({
      method: 'POST',
      url: '/api/session/pair',
      headers: { 'x-score-client': 'web' },
      payload: { token: app.pairing.createToken() },
    })
    const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
    world = {
      env,
      app,
      port,
      fake,
      cookie,
      workspace,
      hermesCalls,
      vault,
      removed,
      ended,
      request: (method, url, payload, key) =>
        app.inject({
          method,
          url,
          headers: {
            'x-score-client': 'web',
            cookie,
            ...(key ? { 'idempotency-key': key } : {}),
          },
          ...(payload ? { payload } : {}),
        }),
    }
    addProvider('example', 'Example')
  })
  afterEach(async () => {
    await coding.close()
    await world.app.close()
    await world.vault?.close()
    await fake.stop()
    await world.env.ingest.close()
    world.env.db.close()
    for (const folder of [world.env.home, world.workspace])
      rmSync(folder, { recursive: true, force: true })
  })
}

/** Without a folder, which most of these tests begin with; `workspace: undefined` gives it one of its own (RT.U1-21). */
export const create = (id: string, over: object = {}, key?: string) =>
  world.request(
    'POST',
    '/api/score-agents',
    { id, name: 'Writer', style, model, workspace: null, ...over },
    key,
  )

export const createCoder = (id: string, name = id) =>
  world.request('POST', '/api/coding-agents', {
    id,
    name,
    runtime: 'codex',
    style,
    workspace: world.workspace,
    permission: 'read-only',
    acknowledgeReads: true,
  })

/** The room everyone is in, which startup makes. */
export async function makeTeamRoom(): Promise<void> {
  const ids = (await team()).map((agent) => agent.id)
  await world.env.ingest.submit({
    source: 'rooms',
    identity: 'team',
    apply: ({ sqlite, now }) => ensureTeamRoom(sqlite, ids, now),
  })
}
export function teamMembers(): string[] {
  const { sqlite } = world.env.db
  const row = sqlite.prepare('SELECT members FROM rooms WHERE id = ?').get(teamRoomId(sqlite))
  return JSON.parse((row as { members: string }).members) as string[]
}
/** What open browsers were told about the agent, oldest first. */
export const eventsOf = (id: string): AgentSummary[] =>
  world.env.db.sqlite
    .prepare(
      `SELECT data FROM events WHERE type = 'agent.updated' AND json_extract(data, '$.id') = ? ORDER BY seq`,
    )
    .all(id)
    .map((row) => JSON.parse((row as { data: string }).data) as AgentSummary)

/** Makes the agent and gives its profile. */
export async function made(id = 'writer', over: object = {}) {
  const response = await create(id, over)
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as Record<string, unknown>
}
export const profile = async (id = 'writer') =>
  (await world.request('GET', `/api/agents/${id}/profile`)).json() as Record<string, unknown>
export const put = (section: string, text: string, baseRevision: number, key?: string) =>
  world.request('PUT', `/api/agents/writer/profile/${section}`, { text, baseRevision }, key)
export const team = async () =>
  (await world.request('GET', '/api/agents')).json().items as AgentDetail[]
export const refusal = (response: { statusCode: number; json: () => unknown }) => {
  const { error } = response.json() as { error: { code: string; message: string } }
  return [response.statusCode, error.code, error.message]
}
