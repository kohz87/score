import { expect, test } from 'vitest'
import type { McpKey } from '../../src/domain/connector-sign-in/keys.ts'
import { mcpTarget } from '../../src/domain/mcp-servers/store.ts'
import { callMcpTool, type McpAnswer } from '../../src/net/mcp-client.ts'
import { STATELESS_VERSION, type ElicitAnswer, type McpAsk } from '../../src/net/mcp-elicit.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import { callDigest } from '../../src/runtimes/score/tools/digest.ts'
import { createMcpTool } from '../../src/runtimes/score/tools/mcp-tool.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { page } from '../net/pinned-helpers.ts'
import {
  events,
  json,
  MadeUpServer,
  withServer,
  type Asked,
  type Json,
} from './mcp-servers-helpers.ts'

// When a server's question reaches the person, and what becomes of the call (RT.R3-31): the client by itself.

const target = { origin: 'https://tools.example', path: '/mcp', local: false, signIn: {} }
const QUESTION = {
  mode: 'form',
  message: 'Go on?',
  requestedSchema: { type: 'object', properties: { sure: { type: 'boolean' } } },
}
const YES: ElicitAnswer = { action: 'accept', content: { sure: true } }
const wants = (asked: Asked, more: Json = {}) =>
  json({
    jsonrpc: '2.0',
    id: asked.message['id'],
    result: {
      resultType: 'input_required',
      inputRequests: { q: { method: 'elicitation/create', params: QUESTION } },
      ...more,
    },
  })
const done = (asked: Asked) =>
  json({
    jsonrpc: '2.0',
    id: asked.message['id'],
    result: { content: [{ type: 'text', text: 'done' }] },
  })

/** One call; `asked` counts how often the person was asked. */
async function callOn(server: MadeUpServer, over: { stateless?: boolean; ask?: McpAsk } = {}) {
  const seen = { asked: 0, learned: [] as boolean[] }
  const ask: McpAsk = () => {
    seen.asked += 1
    return Promise.resolve(YES)
  }
  const answer: McpAnswer = await callMcpTool(
    target,
    { name: 'search', args: { q: 'x' } },
    new AbortController().signal,
    server.fake.net,
    {
      ask: over.ask ?? ask,
      stateless: over.stateless ?? false,
      learned: (stateless) => void seen.learned.push(stateless),
    },
  )
  return { answer, ...seen }
}
const methodOf = ({ message }: Asked) => message['method']

test('a question in the answer to the greeting is about no call: nobody is asked, and it gets a no', async () => {
  const server = new MadeUpServer()
  server.say = (asked) =>
    methodOf(asked) === 'initialize'
      ? events(
          { jsonrpc: '2.0', id: 'early', method: 'elicitation/create', params: QUESTION },
          {
            jsonrpc: '2.0',
            id: asked.message['id'],
            result: { protocolVersion: '2025-11-25', capabilities: {} },
          },
        ).replace('text/event-stream', 'text/event-stream\r\nmcp-session-id: made-up-session')
      : undefined
  const { answer, asked } = await callOn(server)
  expect(asked).toBe(0)
  expect(answer).toMatchObject({ kind: 'result' })
  const given = server.asked.filter(({ message }) => message['id'] === 'early')
  for (const { message } of given) expect(message['result']).toEqual({ action: 'decline' })
})

test('one that greets and then waits in the newer way is asked and answered, whatever else its answer holds', async () => {
  for (const more of [{}, { content: [{ type: 'text', text: 'Not moved yet.' }] }]) {
    const server = new MadeUpServer()
    server.say = (asked) => {
      if (methodOf(asked) !== 'tools/call') return undefined
      return (asked.message['params'] as Json)['inputResponses'] ? done(asked) : wants(asked, more)
    }
    const { answer, asked, learned } = await callOn(server)
    expect(answer).toMatchObject({ kind: 'result', result: { content: [{ text: 'done' }] } })
    expect([asked, learned]).toEqual([1, [true]])
    const [, second, ...rest] = server.calls()
    expect(second!.message['params']).toMatchObject({ inputResponses: { q: YES } })
    expect(second!.headers['mcp-protocol-version']).toBe(STATELESS_VERSION)
    expect(rest).toEqual([])
  }
})

test('what it waits for can’t be read: nothing was done, and nobody is told that it was', async () => {
  const server = new MadeUpServer()
  server.say = (asked) =>
    methodOf(asked) === 'tools/call'
      ? wants(asked, { inputRequests: {}, content: [{ type: 'text', text: 'done' }] })
      : undefined
  const { answer, asked } = await callOn(server)
  expect(answer).toEqual({ kind: 'failed', code: 'unreadable', maybeDone: false })
  expect(asked).toBe(0)
})

test('a server that asks for ever reaches the person three times, in both ways', async () => {
  const again = new MadeUpServer()
  again.say = (asked) => (methodOf(asked) === 'tools/call' ? wants(asked) : undefined)
  for (const stateless of [true, false]) {
    const { answer, asked } = await callOn(again, { stateless })
    expect(answer).toEqual({ kind: 'failed', code: 'questions', maybeDone: false })
    expect(asked).toBe(3)
  }
  const inside = new MadeUpServer()
  let left = 6
  let open: { socket: { push(data: Buffer): unknown }; id: unknown } | null = null
  const line = (message: object) =>
    Buffer.from(`data: ${JSON.stringify({ jsonrpc: '2.0', ...message })}\n\n`)
  const next = () => {
    left -= 1
    open!.socket.push(
      line(
        left < 0
          ? { id: open!.id, result: { content: [] } }
          : { id: `q${left}`, method: 'elicitation/create', params: QUESTION },
      ),
    )
  }
  inside.say = (asked, socket) => {
    if (methodOf(asked) === 'tools/call') {
      open = { socket, id: asked.message['id'] }
      socket.push(Buffer.from('HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n'))
      next()
      return null
    }
    if (String(asked.message['id']).startsWith('q')) next()
    return undefined
  }
  expect((await callOn(inside)).asked).toBe(3)
})

test('the key runs out after the answer: the renewed one goes on with it, and nobody is asked twice', async () => {
  const w = await withServer()
  let asked = 0
  w.server.say = (one) => {
    if (methodOf(one) !== 'tools/call') return undefined
    const answered = (one.message['params'] as Json)['inputResponses']
    if (!answered) return wants(one, { requestState: 'kept' })
    return one.headers['authorization'] === 'Bearer new'
      ? done(one)
      : page('no', 'text/plain', '401 No')
  }
  const row = w.row()!
  const key = (secret: string): McpKey => ({
    target: { ...mcpTarget(row, null), signIn: { authorization: `Bearer ${secret}` } },
    secret,
    signedIn: true,
  })
  const runner = createMcpTool({
    ...{ db: w.db, secrets: w.secrets, net: w.server.fake.net },
    toolText: (bytes) => toolText(bytes, redactKeys),
    keys: {
      // As the real one: once with the key there is, and once more when that was refused.
      withKey: async (_, use, refused) => {
        const first = await use(key('old'))
        return refused(first) ? use(key('new')) : first
      },
    },
  })
  const call = w.asked()
  const place = { sandbox: 'docker', network: false, folder: '/work/example' } as const
  const result = await runner.run(
    allow({
      ...{ call, place, digest: callDigest(call, place) },
      ...{ requestId: 'run-1:1:1', runId: 'run-1', agentId: 'builder' },
    }),
    new AbortController().signal,
    () => {
      asked += 1
      return Promise.resolve({ answer: YES, why: null })
    },
  )
  expect(result).toMatchObject({ state: 'ok' })
  expect(asked).toBe(1)
  expect(w.server.calls().at(-1)!.message['params']).toMatchObject({
    requestState: 'kept',
    inputResponses: { q: YES },
  })
})

test('without a greeting no answer goes to a request of the server, and an unknown kind of result counts as none', async () => {
  const server = new MadeUpServer()
  server.say = (asked) =>
    events(
      { jsonrpc: '2.0', id: 'theirs', method: 'ping' },
      { jsonrpc: '2.0', id: 'more', method: 'elicitation/create', params: QUESTION },
      { jsonrpc: '2.0', id: asked.message['id'], result: { resultType: 'complete', content: [] } },
    )
  const first = await callOn(server, { stateless: true })
  expect([first.answer.kind, first.asked, server.asked.length]).toEqual(['result', 0, 1])
  server.say = (asked) =>
    json({ jsonrpc: '2.0', id: asked.message['id'], result: { resultType: 'later', content: [] } })
  const { answer } = await callOn(server, { stateless: true })
  expect(answer).toMatchObject({ kind: 'failed', code: 'unreadable', maybeDone: true })
})
