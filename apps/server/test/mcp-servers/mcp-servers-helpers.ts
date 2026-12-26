import type { McpServer, McpTool } from '@score/contract'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { randomBytes } from 'node:crypto'
import { afterEach, expect } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { sealer } from '../../src/auth/sealing.ts'
import { loadConfig } from '../../src/config.ts'
import type { ConnectorPrograms } from '../../src/connector-programs/programs.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { STATELESS_VERSION } from '../../src/net/mcp-elicit.ts'
import { mcpSecrets, mcpServerRow } from '../../src/domain/mcp-servers/store.ts'
import { mcpLevel, mcpToolsFor } from '../../src/domain/mcp-servers/tools.ts'
import { insertProvider } from '../../src/domain/model-providers.ts'
import { insertScoreAgent } from '../../src/domain/score-agents/store.ts'
import { registerConnectorProgramRoutes } from '../../src/http/connector-programs.ts'
import { registerMcpServerRoutes } from '../../src/http/mcp-servers.ts'
import { headerFault } from '../../src/fake/mcp-header-rules.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import { shownCompletely } from '../../src/runtimes/score/tools/card.ts'
import { checkCall } from '../../src/runtimes/score/tools/check-call.ts'
import { callDigest } from '../../src/runtimes/score/tools/digest.ts'
import {
  decide,
  type GateDecision,
  type GateFacts,
} from '../../src/runtimes/score/tools/gate-rules.ts'
import { createMcpTool } from '../../src/runtimes/score/tools/mcp-tool.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { quickPassword } from '../model-providers/model-providers-helpers.ts'
import { fakeNet, page, type FakeNet, type FakeSocket } from '../net/pinned-helpers.ts'
import { database, NOW, iso } from '../prices/prices-helpers.ts'

// A made-up MCP server behind a made-up network: no socket is opened, and every secret is made up.

export const PASSWORD = 'made-up password'
export const SECRET = 'made-up secret of a server 1'
export type McpCall = Extract<CheckedCall, { tool: 'mcp' }>
export type Json = Record<string, unknown>

export const json = (message: unknown, headers = ''): string =>
  page(Buffer.from(JSON.stringify(message)).toString('latin1'), `application/json${headers}`)
export const events = (...messages: unknown[]): string =>
  page(
    messages.map((one) => `event: message\ndata: ${JSON.stringify(one)}\n\n`).join(''),
    'text/event-stream',
  )
export const tool = (name: string, over: Json = {}): Json => ({
  name,
  description: `Does ${name}`,
  inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
  ...over,
})

export interface Asked {
  verb: string
  path: string
  host: string
  headers: Record<string, string>
  message: Json
  raw: string
}
function readRequest(raw: string): Asked {
  const [head, body = ''] = raw.split('\r\n\r\n')
  const [first, ...lines] = head!.split('\r\n')
  const [verb, path] = first!.split(' ') as [string, string]
  const headers = Object.fromEntries(
    lines.map((line) => [
      line.slice(0, line.indexOf(':')).toLowerCase(),
      line.slice(line.indexOf(':') + 2),
    ]),
  )
  return {
    verb, path, headers, raw,
    host: headers['host']!,
    message: body ? (JSON.parse(Buffer.from(body, 'latin1').toString()) as Json) : {},
  } // prettier-ignore
}

/** As a server of 2026-07-28 does before anything else. */
function refusedFor({ headers, message }: Asked, tools: readonly unknown[]): string | null {
  const schemaOf = (name: string) =>
    (tools as Json[]).find((one) => one?.['name'] === name)?.['inputSchema']
  const error = headerFault({ headers, message }, schemaOf)
  const said = JSON.stringify({ jsonrpc: '2.0', id: message['id'], error })
  return error && page(said, 'application/json', '400 Bad Request')
}

/** Answers like an MCP server. `say` comes first: a text is sent as it is, undefined leaves it to the made-up server. */
export class MadeUpServer {
  tools: unknown[] = [tool('search')]
  asked: Asked[] = []
  say: (asked: Asked, socket: FakeSocket) => string | null | undefined = () => undefined
  result: (params: Json) => Json = () => ({ content: [{ type: 'text', text: 'found' }] })
  readonly fake: FakeNet
  constructor(parts: Omit<NonNullable<Parameters<typeof fakeNet>[0]>, 'answer'> = {}) {
    this.fake = fakeNet({
      ...parts,
      answer: (raw, socket) => {
        const asked = readRequest(raw)
        this.asked.push(asked)
        const said = refusedFor(asked, this.tools) ?? this.say(asked, socket)
        // Null: it says nothing, or already did on the socket.
        if (said !== null) socket.reply(said ?? this.usual(asked))
      },
    })
  }
  usual({ message, headers }: Asked): string {
    const { id, method, params } = message
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    if (method === 'initialize')
      return page(
        JSON.stringify(
          reply({ protocolVersion: (params as Json)['protocolVersion'], capabilities: {} }),
        ),
        'application/json\r\nmcp-session-id: made-up-session',
      )
    const greeted = headers['mcp-session-id'] === 'made-up-session'
    if (!greeted && headers['mcp-protocol-version'] !== STATELESS_VERSION)
      return page('', 'text/plain', '400 No')
    if (method === 'tools/list') return json(reply({ tools: this.tools }))
    if (method === 'tools/call') return json(reply(this.result(params as Json)))
    return page('', 'text/plain', '202 Accepted')
  }
  methods = (): unknown[] => this.asked.map(({ verb, message }) => message['method'] ?? verb)
  calls = (): Asked[] => this.asked.filter(({ message }) => message['method'] === 'tools/call')
}

const apps: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

const PLACE = { sandbox: 'docker', network: false, folder: '/work/example' } as const
export const body = {
  id: 'example',
  label: 'Example',
  url: 'https://tools.example/mcp',
  local: false,
  auth: 'none',
}
export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

/** `programs`: with connectors that are programs, made over the same database. */
export async function world(
  server = new MadeUpServer(),
  programsOf: (db: ScoreDb) => ConnectorPrograms | undefined = () => undefined,
) {
  const db = database()
  const programs = programsOf(db)
  const log: string[] = []
  const answers: string[] = []
  const box = sealer(randomBytes(32))
  const secrets = mcpSecrets(() => box)
  /** What happens elsewhere while the password is checked. */
  const during = { password: () => {} }
  insertProvider(
    db.sqlite,
    { id: 'p', kind: 'openai', label: 'P', baseUrl: 'https://p.example', local: false, pricing: 'none' },
    iso(NOW),
  ) // prettier-ignore
  for (const id of ['builder', 'reviewer'])
    insertScoreAgent(
      db.sqlite,
      { id, name: id, role: '', effort: null, model: { providerId: 'p', model: 'm' }, fallbacks: [] },
      iso(NOW),
    ) // prettier-ignore
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: { level: 'trace', stream: { write: (line: string) => void log.push(line) } },
    db,
  })
  apps.push(app)
  const security = {
    async verify(given: unknown) {
      await quickPassword(PASSWORD).verify(given)
      during.password()
    },
  }
  registerMcpServerRoutes(app, { db, secrets, security, net: server.fake.net, programs })
  if (programs) registerConnectorProgramRoutes(app, { db, programs, security })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  async function request(
    method: Method,
    url: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    const response = await app.inject({
      method,
      url: `/api/mcp-servers${url}`,
      headers: { 'x-score-client': 'web', cookie, ...headers },
      ...(payload === undefined ? {} : { payload: payload as object }),
    })
    answers.push(response.body, JSON.stringify(response.headers))
    return response
  }
  const runner = createMcpTool({
    db,
    secrets,
    toolText: (bytes) => toolText(bytes, redactKeys),
    net: server.fake.net,
    programs,
  })
  const w = {
    app, db, during, log, answers, secrets, server, request, runner,
    row: () => mcpServerRow(db.sqlite, 'example'),
    async view(): Promise<McpServer> {
      return (await request('GET', '')).json().items[0]
    },
    async test(): Promise<McpServer> {
      const response = await request('POST', '/example/test', {})
      expect(response.statusCode, response.body).toBe(200)
      return response.json()
    },
    level(tool: Pick<McpTool, 'name' | 'digest'>, level: string) {
      return request('PUT', `/example/tools/${encodeURIComponent(tool.name)}`, {
        level,
        digest: tool.digest,
        ...(level === 'run' ? { password: PASSWORD } : {}),
      })
    },
    /** What a model that is shown the tools now would call. */
    asked(name = 'search', args: unknown = { q: 'x' }, agentId = 'builder'): McpCall {
      const tools = mcpToolsFor(db.sqlite, agentId)
      const table = nameTable(['shell', ...tools])
      const shown = tools.find((one) => one.name === name)
      const checked = checkCall(shown ? table.toModel(shown)! : 'nothing', args, table)
      if (!checked.ok) throw new Error(checked.text)
      if (checked.call.tool !== 'mcp') throw new Error('Not an MCP call')
      return checked.call
    },
    gate(
      call: CheckedCall,
      { agentId = 'builder', mode = 'manual' as GateFacts['mode'], grants = [] as string[] } = {},
    ): GateDecision {
      if (call.tool !== 'mcp') throw new Error('Not an MCP call')
      return decide(call, PLACE, {
        mode,
        never: [],
        goAhead: new Set(),
        command: null,
        grants: new Set(grants),
        mcp: mcpLevel(db.sqlite, agentId, call),
        own: null,
        shown: shownCompletely(call, redactKeys, null),
      })
    },
    /** Runs it as if the gate had allowed it. */
    run: (call: CheckedCall, agentId = 'builder', signal = new AbortController().signal) =>
      runner.run(
        allow({
          call,
          place: PLACE,
          digest: callDigest(call, PLACE),
          requestId: 'run-1:1:1',
          runId: 'run-1',
          agentId,
        }),
        signal,
      ),
  } // prettier-ignore
  return w
}
export type World = Awaited<ReturnType<typeof world>>

/** With the server `example`, listed and ticked for the builder. */
export async function withServer(over: Json = {}, server = new MadeUpServer()): Promise<World> {
  const w = await world(server)
  const made = await w.request('POST', '', { ...body, ...over })
  expect(made.statusCode, made.body).toBe(201)
  await w.request('PUT', '/example/agents', { agentIds: ['builder'] })
  await w.test()
  server.asked.length = 0
  return w
}
export const bearer = { auth: 'bearer', secret: SECRET, password: PASSWORD }
export const refusal = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json().error?.code,
]
