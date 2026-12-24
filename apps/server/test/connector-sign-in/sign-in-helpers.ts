import type { McpServer } from '@score/contract'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { randomBytes } from 'node:crypto'
import { afterEach, expect } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { sealer } from '../../src/auth/sealing.ts'
import { loadConfig } from '../../src/config.ts'
import { createSignIns, type SignIns } from '../../src/domain/connector-sign-in/sign-ins.ts'
import { mcpSecrets } from '../../src/domain/mcp-servers/store.ts'
import { MadeUpServices, madeUpCode } from '../../src/fake/connector-services.ts'
import { registerMcpServerRoutes } from '../../src/http/mcp-servers.ts'
import { registerMcpSignInRoutes } from '../../src/http/mcp-sign-ins.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import type { PinnedDeps } from '../../src/net/pinned-client.ts'
import { quickPassword } from '../model-providers/model-providers-helpers.ts'
import { database } from '../prices/prices-helpers.ts'

// Connectors that are signed in to, with made-up services in this process (src/fake/connector-services.ts).

export const PASSWORD = 'made-up password'
export const HERE = 'http://127.0.0.1:8740'
export const RETURN = `${HERE}/b/connectors/signed-in`
export const START = Date.parse('2026-12-24T08:00:00.000Z')
const MINUTE = 60_000

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  await Promise.all(closing.splice(0).map((close) => close()))
})

export async function signInWorld(services = new MadeUpServices(), net: PinnedDeps = services.net) {
  const db = database()
  const box = sealer(randomBytes(32))
  const secrets = mcpSecrets(() => box)
  const time = { now: START }
  const log: string[] = []
  const answers: string[] = []
  const errors: unknown[] = []
  const ingest = createIngest(db)
  const app: FastifyInstance = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: { level: 'trace', stream: { write: (line: string) => void log.push(line) } },
    db,
  })
  closing.push(() => app.close())
  /** The part that a restart makes anew. */
  const make = (): SignIns =>
    createSignIns({
      ...{ db, secrets, sealer: () => box, ingest, net },
      now: () => time.now,
      onError: (error) => void errors.push(error),
    })
  const held = { signIns: make() }
  // The routes keep the object they were given, so a restart changes what is inside it.
  const current = <K extends 'keys' | 'flow'>(name: K): SignIns[K] =>
    new Proxy({} as SignIns[K], { get: (_, field) => Reflect.get(held.signIns[name], field) as unknown }) // prettier-ignore
  const signIns = { ...held.signIns, keys: current('keys'), flow: current('flow') }
  const security = { verify: async (given: unknown) => void (await quickPassword(PASSWORD).verify(given)) } // prettier-ignore
  const deps = { db, signIns, security, net, clock: () => time.now }
  registerMcpServerRoutes(app, { ...deps, secrets })
  registerMcpSignInRoutes(app, deps)

  async function pair(): Promise<string> {
    const paired = await app.inject({
      ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
      payload: { token: app.pairing.createToken() },
    })
    return paired.headers['set-cookie']!.toString().split(';')[0]!
  }
  const cookie = await pair()
  async function request(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    const response = await app.inject({
      ...{ method, url: `/api/${url}` },
      headers: { 'x-score-client': 'web', origin: HERE, cookie, ...headers },
      ...(payload === undefined ? {} : { payload }),
    })
    answers.push(response.body, JSON.stringify(response.headers))
    return response
  }
  const w = {
    app, db, box, time, log, answers, errors, services, secrets, pair, request, held,
    get signIns() {
      return held.signIns
    },
    /** What is in memory is gone. */
    restart(): void {
      held.signIns = make()
    },
    pass: (ms: number) => void (time.now += ms),
    async view(id = 'tickets'): Promise<McpServer | undefined> {
      const { items } = (await request('GET', 'mcp-servers')).json<{ items: McpServer[] }>()
      return items.find((server) => server.id === id)
    },
    state: async (id = 'tickets') => (await w.view(id))?.signIn?.state,
    add: (over: object = {}) =>
      request('POST', 'mcp-servers', {
        ...{ id: 'tickets', label: 'Tickets', url: 'https://service.example.com/mcp' },
        ...{ local: false, auth: 'none', ...over },
      }),
    test: (id = 'tickets') => request('POST', `mcp-servers/${id}/test`, {}),
    start: (id = 'tickets', over: object = {}, headers: Record<string, string> = {}) =>
      request('POST', `mcp-servers/${id}/sign-in`, { password: PASSWORD, ...over }, headers),
    google: (rights: string[], over: object = {}, headers: Record<string, string> = {}) =>
      request('POST', 'mcp-sign-ins/google', { rights, password: PASSWORD, ...over }, headers),
    back: (address: string, over: object = {}, headers: Record<string, string> = {}, code?: Parameters<typeof madeUpCode>[1]) =>
      request(
        'POST',
        'mcp-sign-ins/finish',
        {
          state: new URL(address).searchParams.get('state'),
          code: madeUpCode(address, code),
          iss: new URL(address).origin,
          ...over,
        },
        headers,
      ),
    signOut: (id = 'tickets') => request('POST', `mcp-servers/${id}/sign-out`, {}),
    /** Added, asked, sent away and back. */
    async signedIn(): Promise<void> {
      expect((await w.add()).statusCode).toBe(201)
      const address = addressOf(await w.start())
      const answer = await w.back(address)
      expect([answer.statusCode, answer.body]).toEqual([200, '{"ids":["tickets"]}'])
    },
    /** The tokens each host was called with since the last look. */
    bearers(): { host: string; token: string }[] {
      return services.sent.splice(0).flatMap(({ host, path, headers }) => {
        const token = /^Bearer (.*)$/.exec(headers['authorization'] ?? '')?.[1]
        return path.startsWith('/mcp') && token !== undefined ? [{ host, token }] : []
      })
    },
  } // prettier-ignore
  return w
}
export type SignInWorld = Awaited<ReturnType<typeof signInWorld>>

export function addressOf(response: LightMyRequestResponse): string {
  expect(response.statusCode, response.body).toBe(200)
  return response.json<{ address: string }>().address
}
export const refusal = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ error?: { code: string } }>().error?.code,
]
export const CLIENT = { clientId: 'made-up.apps.example', clientSecret: 'made-up-client-secret-1' }
export { MINUTE }
