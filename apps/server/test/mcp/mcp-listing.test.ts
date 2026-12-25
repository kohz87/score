import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { createMcpServer, servedToolNames, type McpToolDeps } from '../../src/mcp/tools.ts'

// What an MCP client is told and refused, recorded from the code before RT.R3-10 split `mcp/tools.ts` into handlers.
// A changed name, description, schema or order changes what every connected agent sees: change the fixture on purpose.
const RECORDED = JSON.parse(
  readFileSync(new URL('../fixtures/mcp/tools-list.json', import.meta.url), 'utf8'),
) as { tools: { name: string }[] }

const STEP = { capability: `orc_${'a'.repeat(43)}`, commandId: 'command-1' }
/** Arguments each tool accepts. */
const ARGS: Record<string, Record<string, unknown>> = {
  'rooms.list': {},
  'rooms.post': { roomId: 'r1', text: 'hi' },
  'tasks.list': {},
  'tasks.comment': { taskId: 't1', text: 'hi' },
  'tasks.create': { title: 'x' },
  'tasks.finish': { result: 'x', outcome: 'done' },
  'tasks.block': { reason: 'x' },
  'orch.plan': { ...STEP, entries: ['x'] },
  'orch.assign': { ...STEP, agent: 'builder', instruction: 'x' },
  'orch.cancel': { ...STEP, stepId: 's1' },
  'orch.ask': { ...STEP, question: 'x' },
  'orch.requestApproval': { ...STEP, stepId: 's1' },
  'orch.note': { ...STEP, text: 'x' },
  'orch.finish': { ...STEP, outcome: 'success', summary: 'x' },
  'orch.vote': { ...STEP, question: 'x', options: ['a', 'b'], k: 3 },
  'orch.check': STEP,
  'orch.receipt': STEP,
  'knowledge.search': { query: 'x' },
  'knowledge.read': { path: 'a.md' },
  'knowledge.write': { path: 'a.md', body: 'x' },
  'knowledge.tag': { path: 'a.md', add: ['x'] },
  'boards.list': {},
  'boards.read': { board: 'b1' },
  'boards.change': { board: 'b1', changes: [{ type: 'add', text: 'x' }] },
  'apps.list': {},
  'apps.read': { app: 'a1' },
  'apps.set_data': { app: 'a1', version: 1, data: [1] },
  'apps.new_version': { app: 'a1', version: 1, html: '<p>' },
}

interface Setup {
  enabled?: boolean
  writesEnabled?: boolean
  knowledge?: boolean
  orchestrator?: boolean
  begin?: () => (() => void) | undefined
}

function make({ enabled = true, writesEnabled = true, begin, ...offer }: Setup = {}) {
  const reached: string[] = []
  const reach = (what: string) => () => {
    reached.push(what)
    throw new Error('reached the handler')
  }
  const deps = {
    db: { read: reach('db') },
    access: { get: () => ({ enabled, writesEnabled }) },
    ingest: { submit: reach('ingest') },
    port: { taskAction: reach('port') },
    boards: { list: reach('boards'), read: reach('boards'), draw: reach('boards') },
    apps: {
      store: {
        list: reach('apps'),
        read: reach('apps'),
        renew: reach('apps'),
        propose: reach('apps'),
      },
      guide: '',
    },
    ...(offer.knowledge === false
      ? {}
      : {
          knowledge: {
            search: reach('knowledge'),
            read: reach('knowledge'),
            write: reach('knowledge'),
            tag: reach('knowledge'),
          },
        }),
    ...(offer.orchestrator === false
      ? {}
      : { orchestrator: { handleTool: reach('orchestrator') } }),
  } as unknown as McpToolDeps
  return { server: createMcpServer('builder', deps, begin), reached }
}

/** The answer as it goes over the wire: the SDK's own client would parse and rebuild it. */
async function ask(
  server: ReturnType<typeof createMcpServer>,
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const [client, transport] = InMemoryTransport.createLinkedPair()
  const answer = new Promise<JSONRPCMessage>((resolve) => {
    client.onmessage = resolve
  })
  await server.connect(transport)
  await client.start()
  await client.send({ jsonrpc: '2.0', id: 1, method, params })
  const message = await answer
  await server.close()
  return (message as { result?: unknown }).result
}

const refusal = async (name: string, setup: Setup) => {
  const { server, reached } = make(setup)
  const result = (await ask(server, 'tools/call', { name, arguments: ARGS[name] })) as {
    isError?: boolean
    content: { text: string }[]
  }
  expect(result.isError, name).toBe(true)
  return { text: result.content[0]!.text, reached: reached.length > 0 }
}

test('the tool listing is byte for byte the recorded one, in the same order', async () => {
  const { server } = make()
  expect(JSON.stringify(await ask(server, 'tools/list'))).toBe(JSON.stringify(RECORDED))
  expect(servedToolNames(server)).toEqual(RECORDED.tools.map((tool) => tool.name))
  expect(Object.keys(ARGS)).toEqual(RECORDED.tools.map((tool) => tool.name))
})

test('without knowledge or an orchestrator, only their tools are missing', async () => {
  for (const knowledge of [true, false])
    for (const orchestrator of [true, false]) {
      const { server } = make({ knowledge, orchestrator })
      const left = RECORDED.tools.filter(
        ({ name }) =>
          (knowledge || !name.startsWith('knowledge.')) &&
          (orchestrator || !name.startsWith('orch.')),
      )
      expect(JSON.stringify(await ask(server, 'tools/list'))).toBe(JSON.stringify({ tools: left }))
    }
})

test('with MCP access off, no tool reaches its handler', async () => {
  for (const name of Object.keys(ARGS))
    expect(await refusal(name, { enabled: false }), name).toEqual({
      reached: false,
      text: 'mcp_off: MCP access is turned off for this agent in Score',
    })
})

test('with writing off, only the writing tools are refused', async () => {
  const writing = [
    ...['rooms.post', 'tasks.comment', 'tasks.create', 'tasks.finish', 'tasks.block'],
    ...['knowledge.write', 'knowledge.tag', 'boards.change', 'apps.set_data', 'apps.new_version'],
  ]
  for (const name of Object.keys(ARGS))
    expect(await refusal(name, { writesEnabled: false }), name).toEqual(
      writing.includes(name)
        ? {
            reached: false,
            text: 'mcp_writes_off: Writing through MCP is turned off for this agent in Score. Read tools still work.',
          }
        : { reached: true, text: 'reached the handler' },
    )
})

test('a tool that would start after its request ended is refused; each started one ends once', async () => {
  let ended = 0
  for (const name of Object.keys(ARGS).filter((tool) => !tool.startsWith('orch.'))) {
    expect(await refusal(name, { begin: () => undefined }), name).toEqual({
      reached: false,
      text: 'aborted: the MCP request ended before this tool could start',
    })
    ended = 0
    await refusal(name, { begin: () => () => void (ended += 1) })
    expect(ended, name).toBe(1)
  }
})
