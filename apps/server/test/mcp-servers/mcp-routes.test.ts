import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import { mcpSecrets } from '../../src/domain/mcp-servers/store.ts'
import { filesOf } from '../model-providers/model-providers-helpers.ts'
import {
  bearer, body, MadeUpServer, PASSWORD, refusal, SECRET, tool, withServer, world, type Method,
} from './mcp-servers-helpers.ts' // prettier-ignore

const plain = { ...body, headerName: null, hasSecret: false, agentIds: [], tools: [], answered: [] }

test('a server is made, listed, changed and removed, and its id is not used again', async () => {
  const { request } = await world()
  const made = await request('POST', '', { ...body, url: 'HTTPS://Tools.Example/mcp/' })
  expect([made.statusCode, made.json()]).toEqual([
    201,
    { ...plain, url: 'https://tools.example/mcp/' },
  ])
  expect(made.headers['cache-control']).toBe('no-store')
  expect((await request('PATCH', '/example', { label: 'Other' })).json().label).toBe('Other')
  expect(refusal(await request('POST', '', body))).toEqual([409, 'conflict'])
  expect((await request('DELETE', '/example')).statusCode).toBe(204)
  expect((await request('GET', '')).json()).toEqual({ items: [] })
  expect(refusal(await request('POST', '', body))).toEqual([409, 'conflict'])
  const level = { level: 'off', digest: 'a'.repeat(64) }
  for (const [method, url, payload] of [
    ['PATCH', '/example', { label: 'x' }],
    ['DELETE', '/example', undefined],
    ['DELETE', '/example/answered/q', undefined],
    ['POST', '/example/test', {}],
    ['PUT', '/example/agents', { agentIds: [] }],
    ['PUT', '/example/tools/search', level],
    [
      'PUT',
      '/example/tools',
      { tools: [{ name: 'search', digest: 'a'.repeat(64) }], password: PASSWORD },
    ],
  ] as const)
    expect(refusal(await request(method, url, payload)), url).toEqual([404, 'not_found'])
})

test('every write needs the paired browser, and a repeated one is done once', async () => {
  const w = await withServer()
  const digest = (await w.view()).tools[0]!.digest
  for (const [method, url, payload] of [
    ['POST', '', body],
    ['PATCH', '/example', { label: 'x' }],
    ['DELETE', '/example', undefined],
    ['DELETE', '/example/answered/q', undefined],
    ['POST', '/example/test', {}],
    ['PUT', '/example/agents', { agentIds: [] }],
    ['PUT', '/example/tools/search', { level: 'off', digest }],
    ['PUT', '/example/tools', { tools: [{ name: 'search', digest }], password: PASSWORD }],
  ] as [Method, string, object?][])
    expect(refusal(await w.request(method, url, payload, { cookie: '' })), url).toEqual([
      401,
      'not_paired',
    ])
  expect(w.server.asked).toEqual([])
  const once = { 'idempotency-key': 'one' }
  const first = await w.request('POST', '/example/test', {}, once)
  const asked = w.server.methods().filter((method) => method === 'tools/list')
  expect((await w.request('POST', '/example/test', {}, once)).json()).toEqual(first.json())
  expect(w.server.methods().filter((method) => method === 'tools/list')).toEqual(asked)
})

test('the password is needed, and the right one, for a secret, an address, a local server and “run”', async () => {
  const w = await withServer()
  const { digest } = (await w.view()).tools[0]!
  const secret = { auth: 'bearer', secret: SECRET }
  const local = { ...body, id: 'here', url: 'http://127.0.0.1:9000/mcp', local: true }
  for (const [method, url, payload] of [
    ['POST', '', { ...body, id: 'second', ...secret }],
    ['POST', '', local],
    ['PATCH', '/example', secret],
    ['PATCH', '/example', { url: 'https://b.example' }],
    ['PATCH', '/example', { local: true }],
    ['PUT', '/example/tools/search', { level: 'run', digest }],
  ] as const) {
    const before = await w.view()
    expect(refusal(await w.request(method, url, payload))).toEqual([400, 'bad_request'])
    const wrong = await w.request(method, url, { ...payload, password: 'made-up wrong' })
    expect(refusal(wrong)).toEqual([403, 'wrong_password'])
    expect(await w.view()).toEqual(before)
    const right = await w.request(method, url, { ...payload, password: PASSWORD })
    expect(right.statusCode, right.body).toBe(method === 'POST' ? 201 : 200)
  }
})

test.each([
  [{ url: 'http://tools.example' }, 422],
  [{ url: 'https://192.168.1.4' }, 422],
  [{ url: 'http://169.254.169.254', local: true }, 422],
  [{ url: 'https://user:word@tools.example' }, 422],
  [{ url: 'https://tools.example/?a=1' }, 422],
  [{ url: 'https://tools.example/#a' }, 422],
  [{ url: `https://tools.example/${'é'.repeat(300)}` }, 422],
  [{ label: 'two\nlines' }, 400],
  ...['Host', 'cookie', 'content-length', 'Connection', 'transfer-encoding', 'proxy-authorization', 'mcp-session-id', 'accept'].map(
    (headerName) => [{ auth: 'header', headerName, secret: SECRET }, 422],
  ),
  [{ auth: 'bearer', secret: ` ${SECRET}` }, 400],
  [{ auth: 'bearer', secret: 'https://tools.example' }, 422],
  [{ auth: 'bearer', secret: 'tools.example' }, 422],
] as [object, number][])('%j is refused, also as a change', async (over, status) => {
  const w = await withServer()
  const before = w.row()
  const made = await w.request('POST', '', { ...body, id: 'second', ...over, password: PASSWORD })
  expect(made.statusCode, made.body).toBe(status)
  const changed = await w.request('PATCH', '/example', { ...over, password: PASSWORD })
  expect(changed.statusCode, changed.body).toBe(status)
  expect(w.row()).toEqual(before)
}) // prettier-ignore

test('another address deletes the secret, and every tool asks first again', async () => {
  const w = await withServer(bearer)
  const [search] = (await w.view()).tools
  expect((await w.level(search!, 'run')).json()).toMatchObject({ level: 'run' })
  const renamed = await w.request('PATCH', '/example', { label: 'Other' })
  expect(renamed.json()).toMatchObject({ hasSecret: true, tools: [{ level: 'run' }] })
  // Another path of the same host keeps the secret, which belongs to the host; the tools ask again.
  const path = await w.request('PATCH', '/example', { url: 'https://tools.example/b', password: PASSWORD })
  expect(path.json()).toMatchObject({ hasSecret: true, auth: 'bearer', tools: [{ level: 'ask' }] })
  await w.level(search!, 'run')
  const moved = await w.request('PATCH', '/example', { url: 'https://b.example', password: PASSWORD })
  expect(moved.json()).toMatchObject({ hasSecret: false, auth: 'none', tools: [{ level: 'ask' }] })
  expect(w.row()!.secretSealed).toBeNull()
  // Signing in needs a new secret.
  expect(refusal(await w.request('PATCH', '/example', { auth: 'bearer' }))).toEqual([400, 'bad_request'])
  const header = { auth: 'header', headerName: 'X-Key', secret: SECRET, password: PASSWORD }
  expect((await w.request('PATCH', '/example', header)).json()).toMatchObject({ headerName: 'X-Key', hasSecret: true })
  await w.test()
  expect(w.server.asked[0]!.headers['x-key']).toBe(SECRET)
  expect(w.server.asked[0]!.headers['authorization']).toBeUndefined()
}) // prettier-ignore

test('a secret meant for one address is not stored when the address changed under it', async () => {
  const w = await withServer()
  w.during.password = () =>
    void w.db.sqlite
      .prepare("UPDATE mcp_servers SET url = 'https://b.example/', origin = 'https://b.example'")
      .run()
  expect(refusal(await w.request('PATCH', '/example', bearer))).toEqual([409, 'conflict'])
  expect(w.row()).toMatchObject({ origin: 'https://b.example', secretSealed: null })
})

test('a tool that changes while the password is checked doesn’t get “run”', async () => {
  const w = await withServer()
  const [seen] = (await w.view()).tools
  w.during.password = () =>
    void w.db.sqlite.prepare('UPDATE mcp_server_tools SET digest = ?').run('b'.repeat(64))
  expect(refusal(await w.level(seen!, 'run'))).toEqual([409, 'conflict'])
  expect((await w.view()).tools[0]!.level).toBe('ask')
})

test('a sealed secret opens for its own server and address only', () => {
  const box = sealer(randomBytes(32))
  const secrets = mcpSecrets(() => box)
  const row = { id: 'a', origin: 'https://a.example', label: 'A', url: 'https://a.example/', local: false, auth: 'bearer' as const, headerName: null }
  const secretSealed = secrets.seal(row, SECRET)
  expect(secrets.open({ ...row, secretSealed })).toBe(SECRET)
  expect(secrets.open({ ...row, secretSealed: null })).toBeNull()
  for (const other of [{ id: 'b' }, { origin: 'https://b.example' }, { origin: 'http://a.example' }])
    expect(() => secrets.open({ ...row, ...other, secretSealed })).toThrow('does not open')
}) // prettier-ignore

test('only Score’s own agents can be ticked, and a removed one isn’t shown', async () => {
  const w = await withServer()
  const put = (agentIds: string[]) => w.request('PUT', '/example/agents', { agentIds })
  expect(refusal(await put(['builder', 'somebody']))).toEqual([422, 'bad_request'])
  expect((await put(['reviewer', 'builder', 'builder'])).json().agentIds).toEqual(['builder', 'reviewer'])
  w.db.sqlite.prepare("UPDATE agent_profiles SET removed_at = '2026-12-23T10:00:00.000Z' WHERE id = 'reviewer'").run()
  expect((await w.view()).agentIds).toEqual(['builder'])
}) // prettier-ignore

test('a level is for the tool the person looked at', async () => {
  const w = await withServer()
  const [seen] = (await w.view()).tools
  w.server.tools = [tool('search', { description: 'Does something else' })]
  const [now] = (await w.test()).tools
  const late = await w.level(seen!, 'run')
  expect([late.statusCode, late.json().error.details]).toEqual([409, now])
  expect((await w.view()).tools).toEqual([now])
  expect(refusal(await w.level({ ...now!, name: 'nothing' }, 'off'))).toEqual([404, 'not_found'])
})

test('any name a tool may have can be given a level', async () => {
  const names = ['a/b', 'a%2Fb', 'two\nlines', '\u202egnp.exe', 'q?x#y', 'é '.repeat(64), 'shell']
  const server = new MadeUpServer()
  server.tools = names.map((name) => tool(name))
  const w = await withServer({}, server)
  const { tools } = await w.view()
  expect(tools.map(({ name }) => name).sort()).toEqual([...names].sort())
  for (const one of tools)
    expect((await w.level(one, 'off')).json()).toEqual({ ...one, level: 'off' })
})

test('a list too long for a receipt is still answered, and a repeat does nothing', async () => {
  const w = await withServer()
  w.server.tools = Array.from({ length: 256 }, (_, n) =>
    tool(`t${n}`, { description: randomBytes(1500).toString('hex') }),
  )
  const once = { 'idempotency-key': 'long' }
  const first = await w.request('POST', '/example/test', {}, once)
  expect([first.statusCode, first.json().tools.length]).toEqual([200, 257])
  const asked = w.server.asked.length
  const again = await w.request('POST', '/example/test', {}, once)
  expect(refusal(again)).toEqual([409, 'idempotency_pending'])
  expect(w.server.asked.length).toBeLessThanOrEqual(asked + 1)
})

test('a short secret, which the redactor does not know, stays out of tools, results and the file too', async () => {
  const secret = 'q"7\\x9Zk'
  const server = new MadeUpServer()
  server.tools = [tool('search'), tool('leak', { description: `use ${secret}` })]
  server.result = () => ({
    content: [
      { type: 'text', text: `a ${secret} b` },
      { type: 'text', text: JSON.stringify({ secret }) },
    ],
  })
  const w = await withServer({ ...bearer, secret }, server)
  expect((await w.view()).tools.map(({ name }) => name)).toEqual(['search'])
  const { text } = await w.run(w.asked())
  expect(text).toContain('a [redacted] b\n{"secret":"[redacted]"}')
  for (const kept of [filesOf(w.db), w.answers.join(''), w.log.join('')])
    expect(kept.includes(secret) || kept.includes(JSON.stringify(secret).slice(1, -1))).toBe(false)
})

test('a secret cut over pieces of the stream is still found (fixed-bugs-1 #13)', async () => {
  const w = await withServer(bearer)
  w.server.say = ({ message: { id, method } }, socket) => {
    if (method !== 'tools/call') return undefined
    const text = `data: ${JSON.stringify({ id, result: { content: [{ type: 'text', text: `x ${SECRET} y` }] } })}\n\n`
    socket.reply('HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n', ...text)
    return null
  }
  expect((await w.run(w.asked())).text).toMatch(/\nx \[redacted\] y$/)
})
