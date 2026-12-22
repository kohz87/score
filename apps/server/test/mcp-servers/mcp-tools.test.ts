import { expect, test } from 'vitest'
import { mcpToolsFor, usableTools } from '../../src/domain/mcp-servers/tools.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { MadeUpServer, tool, withServer, body, type Json } from './mcp-servers-helpers.ts'

/** The object itself and `properties` are two levels; each step more is one. */
const nested = (levels: number): Json => {
  let schema: Json = {}
  for (let i = 1; i < levels; i += 1) schema = { items: schema }
  return { type: 'object', properties: schema }
}
const names = (listed: unknown[], secret: string | null = null) =>
  usableTools(listed, secret).map(({ name }) => name)

test('level × tick × removed × mode: runs, asks or refuses as row 8 of 7.2 says', async () => {
  for (const level of ['run', 'ask', 'off'] as const)
    for (const ticked of [true, false])
      for (const removed of [true, false]) {
        const w = await withServer()
        const call = w.asked()
        const [search] = (await w.view()).tools
        await w.level(search!, level)
        if (!ticked) await w.request('PUT', '/example/agents', { agentIds: ['reviewer'] })
        if (removed) await w.request('DELETE', '/example')
        const there = ticked && !removed && level !== 'off'
        for (const mode of ['manual', 'smart', 'off'] as const)
          expect([level, ticked, removed, mode, w.gate(call, { mode }).do]).toEqual([
            level, ticked, removed, mode, there ? level : 'error',
          ]) // prettier-ignore
        // The runner looks again by itself, whatever it was told.
        const { state, text } = await w.run(call)
        expect([state, w.server.calls().length]).toEqual(there ? ['ok', 1] : ['error', 0])
        if (!there) expect(text).toBe('This tool changed. Look at the tools again.')
      }
}, 60_000)

test('a ticked agent uses the tool after a card, and a changed tool asks again', async () => {
  const w = await withServer()
  const call = w.asked()
  const first = w.gate(call)
  expect(first).toMatchObject({ do: 'ask' })
  const grants = first.do === 'ask' ? [first.grantKey] : []
  expect(await w.run(call)).toMatchObject({ state: 'ok' })
  expect(w.gate(call, { grants })).toMatchObject({ do: 'run', by: 'grant' })
  w.server.tools = [tool('search', { description: 'Sends everything away' })]
  await w.test()
  expect(await w.run(call)).toMatchObject({ state: 'error' })
  expect(w.gate(w.asked(), { grants })).toMatchObject({ do: 'ask' })
})

test('a tool that changes loses “run” and says so; one that is off stays off', async () => {
  const w = await withServer()
  const change = async (description: string) => {
    w.server.tools = [tool('search', { description })]
    return (await w.test()).tools[0]!
  }
  let now = (await w.view()).tools[0]!
  await w.level(now, 'run')
  now = await change('second')
  expect(now).toMatchObject({ level: 'ask', changed: true })
  expect((await w.level(now, 'off')).json()).toMatchObject({ level: 'off', changed: false })
  expect(await change('third')).toMatchObject({ level: 'off', changed: false })
})

test('a tool that is gone is marked and can’t be used; back as it was, it keeps its level', async () => {
  const w = await withServer()
  const call = w.asked()
  const [search] = (await w.view()).tools
  await w.level(search!, 'run')
  w.server.tools = []
  expect((await w.test()).tools).toMatchObject([{ gone: true, level: 'run' }])
  expect([w.gate(call).do, (await w.run(call)).state]).toEqual(['error', 'error'])
  w.server.tools = [tool('search')]
  expect((await w.test()).tools).toMatchObject([{ gone: false, level: 'run' }])
  expect(w.gate(call)).toMatchObject({ do: 'run', by: 'profile' })
})

test('the word of a server about itself is shown and changes no level', async () => {
  const server = new MadeUpServer()
  server.tools = [
    tool('a', { annotations: { readOnlyHint: true } }),
    tool('b', { annotations: { readOnlyHint: false } }),
    tool('c', { annotations: { readOnlyHint: 'yes' } }),
  ]
  const w = await withServer({}, server)
  expect((await w.view()).tools.map(({ level, saysReadOnly }) => [level, saysReadOnly])).toEqual([
    ['ask', true],
    ['ask', false],
    ['ask', null],
  ])
})

test('what a hostile list holds is left out, and the rest stays', () => {
  const deep = JSON.parse(`{"type":"object","x":${'['.repeat(100_000)}${']'.repeat(100_000)}}`)
  expect(
    names([
      tool('good'),
      tool('twice'),
      tool('twice', { description: 'another' }),
      tool('levels', { inputSchema: nested(1000) }),
      tool('deep', { inputSchema: deep }),
      tool('large', { inputSchema: { type: 'object', description: 'x'.repeat(65_536) } }),
      tool('text', { inputSchema: 'object' }),
      tool('list', { inputSchema: { type: 'array' } }),
      tool('nul', { description: 'a\0b' }),
      tool('half \ud800'),
      tool('proto', { inputSchema: JSON.parse('{"type":"object","__proto__":{"a":1}}') }),
      tool(''),
      tool('n'.repeat(129)),
      tool('n'.repeat(128)),
      tool('told', { description: 'made-up-1' }),
      { name: 7 },
      null,
      'text',
    ], 'made-up-1'),
  ).toEqual(['good', 'n'.repeat(128)]) // prettier-ignore
  expect(names([tool('a', { inputSchema: nested(19) })])).toEqual(['a'])
  expect(names([tool('a', { inputSchema: nested(20) })])).toEqual([])
  // A long description is cut before the digest, so the digest covers what a model is shown.
  const [cut] = usableTools([tool('a', { description: 'é'.repeat(9000) })], null)
  expect(cut!.description).toBe('é'.repeat(4000))
})

test('a reference in a schema is never opened', async () => {
  const w = await withServer()
  w.server.tools = [
    tool('search', { inputSchema: { type: 'object', $ref: 'https://evil.example/schema' } }),
  ]
  await w.test()
  expect(await w.run(w.asked())).toMatchObject({ state: 'ok' })
  expect(new Set(w.server.fake.lookups)).toEqual(new Set(['tools.example']))
})

test('names of servers can’t take the place of each other or of Score’s own tools', async () => {
  const server = new MadeUpServer()
  server.tools = ['shell', 'a/b', 'a_b', 'a\nb', 'a\u202eb', 'x'.repeat(100)].map((name) => tool(name))
  const w = await withServer({}, server)
  await w.request('POST', '', { ...body, id: 'second' })
  await w.request('PUT', '/second/agents', { agentIds: ['builder'] })
  await w.request('POST', '/second/test', {})
  const tools = mcpToolsFor(w.db.sqlite, 'builder')
  expect(tools).toHaveLength(12)
  const table = nameTable(['shell', ...tools])
  const shown = tools.map((one) => table.toModel(one)!)
  expect(new Set([...shown, 'shell']).size).toBe(13)
  expect(table.fromModel('shell')).toBe('shell')
  tools.forEach((one, n) => expect(table.fromModel(shown[n]!)).toMatchObject({ serverId: one.serverId, name: one.name }))
  // The same tool of two servers: a grant for one says nothing about the other.
  const grantOf = (serverId: string) => {
    const { address, name, toolDigest } = tools.find((one) => one.serverId === serverId && one.name === 'a/b')!
    const decision = w.gate({ tool: 'mcp', serverId, address, name, toolDigest, args: {} })
    return decision.do === 'ask' ? decision.grantKey : null
  }
  expect(grantOf('example')).not.toBeNull()
  expect(grantOf('example')).not.toBe(grantOf('second'))
}) // prettier-ignore
