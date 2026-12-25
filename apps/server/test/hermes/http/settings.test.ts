import fs from 'node:fs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  ConfigApplyResponseSchema,
  ConfigPreviewResponseSchema,
  ConfigSearchResponseSchema,
  ConnectResultSchema,
  ConnectionsResponseSchema,
  ModelsResponseSchema,
  HermesCheckSchema,
  ProvidersResponseSchema,
  ProviderItemSchema,
  PluginItemSchema,
  PluginsResponseSchema,
} from '@score/contract'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'
import { setup } from '../live/gateway/helpers.ts'

let env: ReturnType<typeof setup>
let app: ReturnType<typeof buildApp>
let port: FakePort
let headers: { 'x-score-client': string; cookie: string }
beforeEach(async () => {
  env = setup()
  port = new FakePort(1, { db: env.db }, false)
  await port.start(env.ingest)
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port,
    db: env.db,
    ingest: env.ingest,
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  headers = {
    'x-score-client': 'web',
    cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
  }
})
afterEach(async () => {
  await app.close()
  await port.stop()
  await env.ingest.close()
  env.db.close()
  fs.rmSync(env.home, { recursive: true, force: true })
})
const post = (url: string, payload?: object) =>
  app.inject({ method: 'POST', url, headers, ...(payload ? { payload } : {}) })

test('providers list validates and carries usedBy from the agents models', async () => {
  const response = await app.inject('/api/settings/providers')
  expect(response.statusCode).toBe(200)
  const { items } = ProvidersResponseSchema.parse(response.json())
  expect(items.map((item) => item.id)).toEqual([
    'demo',
    'openrouter',
    'anthropic',
    'openai-codex',
    'nous',
  ])
  expect(items.find((item) => item.id === 'demo')!.usedBy.length).toBeGreaterThan(0)
  expect(items.find((item) => item.id === 'openrouter')!.usedBy).toEqual([])
})
test('mutations need a human session; connect returns the terminal command', async () => {
  expect(
    (await app.inject({ method: 'POST', url: '/api/settings/providers/openrouter/connect' }))
      .statusCode,
  ).toBeGreaterThanOrEqual(401)
  const response = await post('/api/settings/providers/openrouter/connect')
  expect(ConnectResultSchema.parse(response.json())).toEqual({
    next: 'run_in_terminal',
    command: 'hermes auth add openrouter',
  })
  expect((await post('/api/settings/providers/nope/connect')).statusCode).toBe(404)
})
test('adding a local provider returns the item, then it lists; duplicates conflict', async () => {
  const body = { label: 'Lab GPU', baseUrl: 'http://10.0.0.5:8080/v1', model: 'llama-3' }
  const created = await post('/api/settings/providers/local', body)
  expect(created.statusCode).toBe(200)
  expect(ProviderItemSchema.parse(created.json())).toMatchObject({ id: 'lab-gpu', usedBy: [] })
  const { items } = ProvidersResponseSchema.parse(
    (await app.inject('/api/settings/providers')).json(),
  )
  expect(items.map((item) => item.id)).toContain('lab-gpu')
  expect((await post('/api/settings/providers/local', body)).statusCode).toBe(409)
  for (const bad of [
    { ...body, baseUrl: 'ftp://x' },
    { ...body, model: '--flag' },
    { ...body, extra: 1 },
  ])
    expect((await post('/api/settings/providers/local', bad)).statusCode).toBe(400)
})
test('connections list, tool server and messaging connect', async () => {
  const connections = ConnectionsResponseSchema.parse(
    (await app.inject('/api/settings/connections')).json(),
  )
  expect(connections.toolServers.length).toBeGreaterThan(0)
  expect(connections.messaging.map((row) => row.platform)).toContain('telegram')
  const server = await post('/api/settings/tool-servers', {
    name: 'docs',
    url: 'https://mcp.example.com/sse',
  })
  expect(ConnectResultSchema.parse(server.json()).next).toBe('run_in_terminal')
  expect((await post('/api/settings/tool-servers', { name: 'docs' })).statusCode).toBe(400)
  expect(
    (await post('/api/settings/tool-servers', { name: 'd', command: ['-x'] })).statusCode,
  ).toBe(400)
  const messaging = await post('/api/settings/messaging/telegram/connect')
  expect(ConnectResultSchema.parse(messaging.json()).next).toBe('form')
  const pairing = await post('/api/settings/messaging/whatsapp/connect')
  expect(ConnectResultSchema.parse(pairing.json()).command).toBe('hermes gateway setup')
  expect((await post('/api/settings/messaging/BAD/connect')).statusCode).toBe(400)
})

const PLANTED = 'fake-secret-do-not-show'
test('config search finds by name and comment and never returns credential-shaped keys', async () => {
  const byName = ConfigSearchResponseSchema.parse(
    (await app.inject('/api/settings/config?q=max_turns')).json(),
  )
  expect(byName.items.map((item) => item.key)).toEqual(['agent.max_turns'])
  expect(byName.items[0]).toMatchObject({ value: 60, file: 'config.yaml' })
  const byComment = ConfigSearchResponseSchema.parse(
    (await app.inject('/api/settings/config?q=long-term%20memory')).json(),
  )
  expect(byComment.items.map((item) => item.key)).toEqual(['memory.enabled'])
  for (const q of ['api_key', 'vision', 'key', '']) {
    const response = await app.inject(`/api/settings/config?q=${q}`)
    expect(response.statusCode).toBe(200)
    expect(response.body).not.toContain(PLANTED)
    expect(response.body).not.toContain('api_key')
  }
  expect((await app.inject('/api/settings/config?q=a&extra=1')).statusCode).toBe(400)
  expect((await app.inject(`/api/settings/config?q=${'a'.repeat(201)}`)).statusCode).toBe(400)
})
test('config apply needs a human session and the preview hash; stale hashes are 409', async () => {
  const changes = [{ key: 'display.compact', value: true }]
  const preview = ConfigPreviewResponseSchema.parse(
    (await post('/api/settings/config/preview', { changes })).json(),
  )
  expect(preview.diff).toContain('+display.compact: true')
  const body = { changes, expectedDiffHash: preview.hash }
  expect(
    (await app.inject({ method: 'POST', url: '/api/settings/config/apply', payload: body }))
      .statusCode,
  ).toBeGreaterThanOrEqual(401)
  const wrong = await post('/api/settings/config/apply', {
    ...body,
    expectedDiffHash: 'f'.repeat(64),
  })
  expect(wrong.statusCode).toBe(409)
  expect(wrong.json()).toMatchObject({ error: { code: 'conflict' } })
  expect((await post('/api/settings/config/apply', { changes })).statusCode).toBe(400)
  const applied = await post('/api/settings/config/apply', body)
  expect(ConfigApplyResponseSchema.parse(applied.json())).toEqual({
    ok: true,
    restartRequired: false,
  })
  const after = ConfigSearchResponseSchema.parse(
    (await app.inject('/api/settings/config?q=display.compact')).json(),
  )
  expect(after.items[0]!.value).toBe(true)
  // The applied change moved the baseline: the old hash no longer matches.
  expect((await post('/api/settings/config/apply', body)).statusCode).toBe(409)
  const restart = [{ key: 'gateway.port', value: 9001 }]
  const second = ConfigPreviewResponseSchema.parse(
    (await post('/api/settings/config/preview', { changes: restart })).json(),
  )
  expect(
    (
      await post('/api/settings/config/apply', { changes: restart, expectedDiffHash: second.hash })
    ).json(),
  ).toEqual({ ok: true, restartRequired: true })
})
test('credential-shaped, env-backed and unknown keys are 400 on preview and apply', async () => {
  for (const key of [
    'auxiliary.vision.api_key',
    'OPENROUTER_API_KEY',
    'providers.x.base_url',
    'nope.nothing',
  ]) {
    const changes = [{ key, value: 'x' }]
    expect((await post('/api/settings/config/preview', { changes })).statusCode).toBe(400)
    expect(
      (await post('/api/settings/config/apply', { changes, expectedDiffHash: 'a'.repeat(64) }))
        .statusCode,
    ).toBe(400)
  }
  const search = await app.inject('/api/settings/config?q=vision')
  expect(search.body).not.toContain(PLANTED)
  for (const bad of [
    [],
    [
      { key: 'display.compact', value: true },
      { key: 'display.compact', value: false },
    ],
  ])
    expect((await post('/api/settings/config/preview', { changes: bad })).statusCode).toBe(400)
})

test('GET /api/models filters by every term, lists available first and validates the query', async () => {
  const all = ModelsResponseSchema.parse((await app.inject('/api/models')).json()).items
  expect(all.length).toBeGreaterThan(4)
  const firstUnavailable = all.findIndex((item) => !item.available)
  expect(all.slice(firstUnavailable).every((item) => !item.available)).toBe(true)
  const gpt = ModelsResponseSchema.parse((await app.inject('/api/models?q=GPT')).json()).items
  expect(new Set(gpt.map((item) => item.provider))).toEqual(
    new Set(['openai-codex', 'nous', 'local']),
  )
  expect(gpt.every((item) => /gpt/i.test(item.model))).toBe(true)
  expect(gpt.find((item) => item.model === 'openai/gpt-6.1-sol')).toMatchObject({
    available: false,
    reason: 'Not on your plan',
  })
  const narrow = ModelsResponseSchema.parse((await app.inject('/api/models?q=gpt%20nous')).json())
  expect(narrow.items.map((item) => item.model)).toEqual(['openai/gpt-6.1-sol'])
  expect((await app.inject(`/api/models?q=${'x'.repeat(101)}`)).statusCode).toBe(400)
})

test('GET /api/models answers an empty list when Hermes cannot say', async () => {
  vi.spyOn(port, 'listModels').mockResolvedValue([])
  expect((await app.inject('/api/models')).json()).toEqual({ items: [] })
})

const patch = (url: string, payload: object) =>
  app.inject({ method: 'PATCH', url, headers, payload })

test('plugins list per profile; enable and disable stick, the bridge stays locked', async () => {
  const list = async (agent: string) =>
    PluginsResponseSchema.parse((await app.inject(`/api/settings/plugins?agent=${agent}`)).json())
      .items
  const before = await list('builder')
  expect(before.find((item) => item.id === 'score-bridge')).toMatchObject({
    enabled: true,
    locked: true,
  })
  const off = await patch('/api/settings/plugins/memory-notes?agent=builder', { enabled: false })
  expect(PluginItemSchema.parse(off.json())).toMatchObject({ id: 'memory-notes', enabled: false })
  expect((await list('builder')).find((item) => item.id === 'memory-notes')!.enabled).toBe(false)
  // Another profile keeps its own state.
  expect((await list('lead')).find((item) => item.id === 'memory-notes')!.enabled).toBe(true)
  expect(
    (await patch('/api/settings/plugins/score-bridge?agent=builder', { enabled: false }))
      .statusCode,
  ).toBe(409)
  expect(
    (await patch('/api/settings/plugins/nope?agent=builder', { enabled: true })).statusCode,
  ).toBe(404)
  expect(
    (await patch('/api/settings/plugins/memory-notes?agent=builder', { enabled: 'yes' }))
      .statusCode,
  ).toBe(400)
  expect((await app.inject('/api/settings/plugins')).statusCode).toBe(400)
  expect((await app.inject('/api/settings/plugins?agent=ghost')).statusCode).toBe(404)
})
test("one Idempotency-Key reused with another ?agent= never replays the first profile's answer", async () => {
  const keyed = (agent: string) =>
    app.inject({
      method: 'PATCH',
      url: `/api/settings/plugins/memory-notes?agent=${agent}`,
      headers: { ...headers, 'idempotency-key': 'same-key' },
      payload: { enabled: false },
    })
  expect((await keyed('reviewer')).statusCode).toBe(200)
  // Audit 2026-10-08: this used to replay reviewer's 200 and leave builder's plugin on.
  expect((await keyed('builder')).statusCode).toBe(409)
  const builder = PluginsResponseSchema.parse(
    (await app.inject('/api/settings/plugins?agent=builder')).json(),
  ).items
  expect(builder.find((item) => item.id === 'memory-notes')!.enabled).toBe(true)
  // The same request again is still a replay.
  expect((await keyed('reviewer')).statusCode).toBe(200)
})
test('plugin changes need a human session', async () => {
  const response = await app.inject({
    method: 'PATCH',
    url: '/api/settings/plugins/memory-notes?agent=builder',
    payload: { enabled: false },
  })
  expect(response.statusCode).toBeGreaterThanOrEqual(401)
})

test('the fake adapter answers the Hermes version check cleanly', async () => {
  const check = HermesCheckSchema.parse((await post('/api/settings/hermes/check')).json())
  expect(check.compatible).toBe(true)
  const accepted = await post('/api/settings/hermes/accept', { hash: check.hash })
  expect(accepted.json()).toEqual({ ok: true })
})

const put = (url: string, payload: object, key = 'k-1') =>
  app.inject({ method: 'PUT', url, headers: { ...headers, 'idempotency-key': key }, payload })
test('messaging fields come from the table; pairing platforms have none', async () => {
  const slack = (await app.inject('/api/settings/messaging/slack/fields')).json()
  expect(slack.browserSetup).toBe(true)
  expect(slack.fields.map((f: { key: string }) => f.key)).toEqual([
    'SLACK_BOT_TOKEN',
    'SLACK_APP_TOKEN',
    'SLACK_ALLOWED_USERS',
  ])
  expect(slack.fields[0]).toMatchObject({ secret: true, required: true })
  expect((await app.inject('/api/settings/messaging/whatsapp/fields')).json()).toEqual({
    fields: [],
    browserSetup: false,
  })
})
test('messaging save: whitelist, required fields, receipt, no value in the response or receipt', async () => {
  const secret = 'xoxb-super-secret-value'
  const spy = vi.spyOn(port, 'saveMessaging')
  const ok = await put('/api/settings/messaging/slack', {
    values: { SLACK_BOT_TOKEN: secret, SLACK_APP_TOKEN: 'xapp-another' },
  })
  expect(ok.statusCode).toBe(200)
  expect(ok.json()).toMatchObject({ platform: 'slack', status: 'connected' })
  expect(ok.body).not.toContain(secret)
  const receipts = env.db.sqlite.prepare('SELECT * FROM request_receipts').all()
  expect(JSON.stringify(receipts)).not.toContain(secret)
  // Same key, same body: replayed (the handler ran once).
  await put('/api/settings/messaging/slack', {
    values: { SLACK_BOT_TOKEN: secret, SLACK_APP_TOKEN: 'xapp-another' },
  })
  expect(spy).toHaveBeenCalledTimes(1)
  const unknown = await put('/api/settings/messaging/slack', { values: { PATH: 'x' } }, 'k-2')
  expect(unknown.statusCode).toBe(400)
  const missing = await put(
    '/api/settings/messaging/slack',
    { values: { SLACK_BOT_TOKEN: secret } },
    'k-3',
  )
  expect(missing.statusCode).toBe(400)
  expect(missing.body).not.toContain(secret)
  const flag = await put(
    '/api/settings/messaging/telegram',
    { values: { TELEGRAM_BOT_TOKEN: '-x' } },
    'k-4',
  )
  expect(flag.statusCode).toBe(400)
  expect(
    (await put('/api/settings/messaging/whatsapp', { values: { A_B: 'x' } }, 'k-5')).statusCode,
  ).toBe(409)
  const anon = await app.inject({
    method: 'PUT',
    url: '/api/settings/messaging/slack',
    payload: { values: {} },
  })
  expect(anon.statusCode).toBeGreaterThanOrEqual(400)
})

test('removing connections (2.0.3): human only, in-use providers refused by name, removals verified', async () => {
  const del = (url: string, withSession = true) =>
    app.inject({ method: 'DELETE', url, ...(withSession ? { headers } : {}) })
  expect(
    (await del('/api/settings/providers/openrouter', false)).statusCode,
  ).toBeGreaterThanOrEqual(401)
  const inUse = await del('/api/settings/providers/demo')
  expect(inUse.statusCode).toBe(409)
  expect(inUse.json().error).toMatchObject({ code: 'provider_in_use' })
  expect(inUse.json().error.message).toMatch(/Pick another model there first/)
  // Nothing stored for a provider that was never connected.
  expect((await del('/api/settings/providers/openrouter')).statusCode).toBe(409)
  expect((await del('/api/settings/providers/anthropic')).statusCode).toBe(204)
  const listed = ProvidersResponseSchema.parse((await app.inject('/api/settings/providers')).json())
  expect(listed.items.map((item) => item.id)).not.toContain('anthropic')
  expect((await del('/api/settings/providers/nope')).statusCode).toBe(404)

  expect((await del('/api/settings/tool-servers/files')).statusCode).toBe(204)
  expect((await del('/api/settings/tool-servers/files')).statusCode).toBe(404)
  // Score's own entry is never removed from here (2.0.4).
  const own = await del('/api/settings/tool-servers/score')
  expect(own.statusCode).toBe(409)
  expect(own.json().error.message).toMatch(/Score’s own tool server/)
  const disconnected = await del('/api/settings/messaging/telegram')
  expect(disconnected.statusCode).toBe(200)
  expect(disconnected.json()).toMatchObject({ platform: 'telegram', status: 'disconnected' })
  expect((await del('/api/settings/messaging/whatsapp')).statusCode).toBe(409)
  const connections = (await app.inject('/api/settings/connections')).json()
  expect(connections.toolServers.map((server: { id: string }) => server.id)).not.toContain('files')
})

test('a local model’s key (2.0.10) never comes back in the response or the receipt, and Add key works for it', async () => {
  const secret = 'sk-local-very-secret-key'
  const add = await app.inject({
    method: 'POST',
    url: '/api/settings/providers/local',
    headers: { ...headers, 'idempotency-key': 'local-k1' },
    payload: { label: 'Keyed lab', baseUrl: 'http://10.0.0.9:8080/v1', model: 'm', apiKey: secret },
  })
  expect(add.statusCode).toBe(200)
  expect(add.body).not.toContain(secret)
  expect(add.json()).toMatchObject({ id: 'keyed-lab', keySet: true })
  const plain = await post('/api/settings/providers/local', {
    label: 'Plain lab',
    baseUrl: 'http://10.0.0.10:8080/v1',
    model: 'm',
  })
  expect(plain.json()).toMatchObject({ id: 'plain-lab', keySet: false })
  const key = await app.inject({
    method: 'POST',
    url: '/api/settings/providers/plain-lab/key',
    headers: { ...headers, 'idempotency-key': 'local-k2' },
    payload: { apiKey: secret },
  })
  expect(key.statusCode).toBe(200)
  expect(key.body).not.toContain(secret)
  expect(key.json()).toMatchObject({ id: 'plain-lab', keySet: true })
  const receipts = env.db.sqlite.prepare('SELECT * FROM request_receipts').all()
  expect(JSON.stringify(receipts)).not.toContain(secret)
})
