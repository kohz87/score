import type { AgentSummary, Engine } from '@score/contract'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { providerKeys, takeEnvironmentKeys } from '../../src/auth/provider-keys.ts'
import { sealer, type Sealer } from '../../src/auth/sealing.ts'
import { loadConfig } from '../../src/config.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import type { KeyReaderFacts } from '../../src/domain/key-readers.ts'
import { providerRow } from '../../src/domain/model-providers.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { HttpError } from '../../src/errors.ts'
import { registerModelProviderRoutes } from '../../src/http/model-providers.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import type { ProviderFor } from '../../src/runtimes/score/types.ts'
import { database } from '../prices/prices-helpers.ts'

// Every key, password and address in these tests is made up, and nothing here reaches a network.

export const PASSWORD = 'made-up password'
export const ROOT = '/api/model-providers'
export const body = {
  id: 'example',
  kind: 'openai-compatible',
  label: 'Example',
  baseUrl: 'https://models.example/v1',
  local: false,
  pricing: 'none',
}
export const madeUpKey = () => `made-up-${randomBytes(18).toString('hex')}`

export const agent = (id: string, engine: Engine | null = 'hermes'): AgentSummary => ({
  id,
  name: `The ${id}`,
  role: '',
  style: { color: '#19C39A', shape: 'hexagon' },
  status: 'idle',
  activity: null,
  model: null,
  served: true,
  engine,
})

/** Compares like the real one, without its slow hash. */
export const quickPassword = (password = PASSWORD) => ({
  verify: async (given: unknown) => {
    if (given !== password) throw new HttpError(403, 'wrong_password', 'Wrong.')
  },
})

const apps: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

export interface Options {
  db?: ScoreDb
  env?: NodeJS.ProcessEnv
  seal?: () => Sealer
  security?: Parameters<typeof registerModelProviderRoutes>[1]['security'] | null
  provider?: ProviderFor
  facts?: KeyReaderFacts
}
export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

/** A server with these routes. `agents` is the team, and may be changed or made to fail while it runs. */
export async function world(options: Options = {}) {
  const db = options.db ?? database()
  const log: string[] = []
  const box = sealer(randomBytes(32))
  const keys = providerKeys({
    sealer: options.seal ?? (() => box),
    environment: takeEnvironmentKeys(options.env ?? {}),
  })
  const team = { agents: [agent('lead')], list: async () => team.agents }
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: { level: 'trace', stream: { write: (line: string) => void log.push(line) } },
    db,
  })
  apps.push(app)
  const facts = options.facts ?? { codexConfined: false, confinedScoreLocal: false }
  registerModelProviderRoutes(app, {
    db,
    port: { engines: { listAgents: () => team.list() } } as unknown as EnginePort,
    keys,
    security: options.security === null ? undefined : (options.security ?? quickPassword()),
    provider: options.provider ?? (() => new FakeProvider()),
    facts: () => facts,
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const answers: string[] = []
  const request = async (
    method: Method,
    url: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> => {
    const response = await app.inject({
      method,
      url: `${ROOT}${url}`,
      headers: { 'x-score-client': 'web', cookie, ...headers },
      ...(payload === undefined ? {} : { payload: payload as object }),
    })
    answers.push(response.body, JSON.stringify(response.headers))
    expect(response.headers['cache-control']).toBe('no-store')
    return response
  }
  return {
    app,
    db,
    keys,
    log,
    answers,
    team,
    request,
    row: (id = 'example') => providerRow(db.sqlite, id),
    putKey: (key: string, over: object = {}, headers: Record<string, string> = {}) =>
      request(
        'PUT',
        '/example/key',
        { key, password: PASSWORD, acceptReaders: ['lead'], ...over },
        headers,
      ),
  }
}
export type World = Awaited<ReturnType<typeof world>>

/** With the provider `example` in it. */
export async function withProvider(options: Options = {}, over: object = {}): Promise<World> {
  const made = await world(options)
  const response = await made.request('POST', '', { ...body, ...over })
  expect(response.statusCode, response.body).toBe(201)
  return made
}

export const refusal = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json().error?.code,
]

/** Every byte the database has on disk: the log and all that Score keeps in folders beside it too. */
export function filesOf(db: ScoreDb): string {
  const { file } = db.sqlite.prepare('PRAGMA database_list').get() as { file: string }
  const folder = dirname(file)
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))
    .join('\n')
}
/** Whether a text holds the key or the first part of it, as it is or as JSON writes it. */
export const holds = (text: string, key: string) =>
  [key, key.slice(0, 12)].some(
    (part) => text.includes(part) || text.includes(JSON.stringify(part).slice(1, -1)),
  )
