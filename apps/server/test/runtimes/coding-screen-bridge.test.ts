import fc from 'fast-check'
import net from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { AskSocket } from '../../src/runtimes/coding/asks/ask-socket.ts'
import { claudeDriver } from '../../src/runtimes/coding/claude.ts'
import { codexDriver } from '../../src/runtimes/coding/codex.ts'
import { McpSession } from '../../src/runtimes/coding/screen/mcp-session.ts'
import { DESKTOP_TOOLS } from '../../src/runtimes/coding/screen/desktop-tools.ts'
import { SCREEN_TOOLS } from '../../src/runtimes/coding/screen/page-tools.ts'
import type { ScreenAnswer } from '../../src/runtimes/coding/screen/types.ts'
import { openScreen, screenServer } from '../fixtures/coding/fake-screen.mjs'
import { base } from './coding-drivers-helpers.ts'

// Decision 249: a program's way to its screen, with the real bridge and line and the arguments each program really gets.

const BRIDGE = fileURLToPath(new URL('../../src/runtimes/coding/screen/screen-bridge.mjs', import.meta.url)) // prettier-ignore
let dir: string
let line: AskSocket
let files = 0
const calls: { name: string; input: unknown }[] = []
const errors: unknown[] = []
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-screen-'))
  line = new AskSocket({ runtimeDir: dir, onError: (error) => errors.push(error) })
  calls.length = 0
  errors.length = 0
})
afterEach(() => {
  line.close()
  rmSync(dir, { recursive: true, force: true })
})

type Call = (name: string, input: unknown, signal: AbortSignal) => Promise<ScreenAnswer>
/** What Score gives one launch. */
async function lent(answer: Call = () => Promise.resolve({ text: 'Fine.' })) {
  const call: Call = (name, input, signal) => {
    calls.push({ name, input })
    return answer(name, input, signal)
  }
  const socket = await line.listen()
  const token = line.expectSession(
    (send) => new McpSession(send, { tools: SCREEN_TOOLS, call }, (error) => errors.push(error)),
  )
  const at = join(dir, `ticket-${(files += 1)}.json`)
  writeFileSync(at, JSON.stringify({ socket, token }))
  const start = { command: process.execPath, args: [BRIDGE, at] }
  const file = join(dir, `mcp-${files}.json`)
  writeFileSync(file, JSON.stringify({ mcpServers: { score_screen: start } }))
  return { token, screen: { ...start, file, waitMs: 60_500 } }
}
type Lent = Awaited<ReturnType<typeof lent>>['screen']
const argsOf = {
  codex: (screen: Lent | null, more = {}) => codexDriver.buildArgs({ ...base, permission: 'read-only', screen, ...more }), // prettier-ignore
  'claude-code': (screen: Lent | null, more = {}) => claudeDriver.buildArgs({ ...base, permission: 'read-only', screen, ...more }), // prettier-ignore
}

for (const [runtime, args] of Object.entries(argsOf)) {
  test(`${runtime} starts it from its own arguments, sees the tools of the turn, and gets a picture in the answer`, async () => {
    const png = Buffer.from('made-up picture')
    const { screen } = await lent(() => Promise.resolve({ text: 'Orders', png }))
    const open = (await openScreen(args(screen)))!
    const { result } = await open.request('tools/list')
    expect(result.tools.map(({ name }: { name: string }) => name)).toEqual(SCREEN_TOOLS.map(({ name }) => name)) // prettier-ignore
    expect((await open.use('look', { picture: true })).result).toEqual({
      content: [
        { type: 'text', text: 'Orders' },
        { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
      ],
    })
    expect(calls).toEqual([{ name: 'look', input: { picture: true } }])
    await open.close()
  })

  test(`${runtime} has none without a screen, and a worker never has one`, async () => {
    const { screen } = await lent()
    expect(screenServer(args(null))).toBeNull()
    expect(screenServer(args(screen, { worker: true }))).toBeNull()
    expect(screenServer(args(screen, { sessionId: 'abc' }))).toEqual({ command: screen.command, args: screen.args }) // prettier-ignore
  })
}

// DT-29: it asked for 45 seconds, heard only that the call was odd, and then waited nine times 5 seconds.
test('a call over a limit is refused with the limit, and the tool says it beforehand', async () => {
  for (const tools of [SCREEN_TOOLS, DESKTOP_TOOLS]) {
    const said: string[] = []
    const heard = async (name: string, input: object) => {
      const done: unknown[] = []
      const session = new McpSession(
        (frame) => {
          const { result } = (frame as { m: { result: { content: { text: string }[] } } }).m
          said.push(result.content[0]!.text)
        },
        { tools, call: (...call) => (done.push(call), Promise.resolve({ text: 'Fine.' })) },
        undefined,
      )
      session.heard({ t: 'm', m: { id: 1, method: 'tools/call', params: { name, arguments: input } } }) // prettier-ignore
      await new Promise((resolve) => setImmediate(resolve))
      return [said.pop(), done.length]
    }
    expect(await heard('wait', { seconds: 45 })).toEqual(['This wasn’t done: “seconds” can be at most 30.', 0]) // prettier-ignore
    expect(await heard('wait', { seconds: 0 })).toEqual(['This wasn’t done: “seconds” can be at least 0.1.', 0]) // prettier-ignore
    expect(await heard('wait', { seconds: 30 })).toEqual(['Fine.', 1])
    const report = { title: 'a'.repeat(161), severity: 'low', steps: 'a', should_be: 'b' }
    expect(await heard('report', report)).toEqual(['This wasn’t done: “title” can be at most 160 characters.', 0]) // prettier-ignore
    // What isn't over a limit is as odd as before, and a name that nobody knows isn't repeated.
    expect((await heard('wait', { seconds: 'long' }))[0]).toContain('couldn’t read this call')
    expect((await heard('wait', { minutes: 99 }))[0]).toContain('couldn’t read this call')
    expect(tools.find(({ name }) => name === 'wait')!.description).toContain('at most 30 seconds')
  }
})

test('Claude Code may use these tools at every level without asking', async () => {
  const { screen } = await lent()
  for (const permission of ['read-only', 'workspace-write'] as const) {
    const args = argsOf['claude-code'](screen, { permission })
    expect(args[args.indexOf('--allowed-tools') + 1]).toContain('mcp__score_screen')
    expect(args).toContain('--strict-mcp-config')
  }
  expect(argsOf.codex(screen)).toContain('mcp_servers.score_screen.tool_timeout_sec=61')
})

test('a ticket is good for one connection; afterwards every call fails and none waits', async () => {
  const { screen } = await lent()
  const first = (await openScreen(argsOf.codex(screen)))!
  const second = (await openScreen(argsOf.codex(screen)))!
  expect(second.hello.error.message).toContain('isn’t there any more')
  expect((await second.use('look')).error.message).toContain('isn’t there any more')
  expect((await first.use('look')).result.isError).toBeUndefined()
  await Promise.all([first.close(), second.close()])
})

test('when the turn ends in the middle of a call, the call ends too', async () => {
  let gone = false
  const { token, screen } = await lent((_name, _input, signal) =>
    new Promise((resolve) => signal.addEventListener('abort', () => {
      gone = true
      resolve({ text: 'late' })
    })),
  ) // prettier-ignore
  const open = (await openScreen(argsOf.codex(screen)))!
  const call = open.use('wait')
  await expect.poll(() => calls.length).toBe(1)
  line.forget(token)
  line.close()
  expect((await call).error.message).toContain('isn’t there any more')
  await expect.poll(() => gone).toBe(true)
  await open.close()
})

test('a fault in Score is one plain sentence for the agent and an error for the log', async () => {
  const { screen } = await lent(() => Promise.reject(new Error('/srv/secret/path')))
  const open = (await openScreen(argsOf.codex(screen)))!
  const { result } = await open.use('look')
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result)).not.toContain('secret')
  expect(errors).toHaveLength(1)
  await open.close()
})

test('LW-s4: whatever a program sends, only a tool of the turn with fitting input is ever called', () => {
  const odd = fc.oneof(
    fc.record({ t: fc.constant('m'), m: fc.record({ id: fc.nat(), method: fc.constantFrom('tools/call', 'tools/list', 'resources/read', 'prompts/get'), params: fc.oneof(fc.anything(), fc.record({ name: fc.oneof(fc.string(), fc.constantFrom(...SCREEN_TOOLS.map(({ name }) => name))), arguments: fc.anything() })) }) }), // prettier-ignore
    fc.anything(),
  )
  fc.assert(
    fc.property(fc.array(odd, { maxLength: 12 }), (frames) => {
      const said: string[] = []
      const session = new McpSession(
        (frame) => said.push(JSON.stringify(frame)),
        {
          tools: SCREEN_TOOLS,
          call(name, input) {
            const tool = SCREEN_TOOLS.find((one) => one.name === name)
            expect(tool?.input.safeParse(input).success).toBe(true)
            return Promise.resolve({ text: '' })
          },
        },
        undefined,
      )
      for (const frame of frames) if (!session.heard(frame)) break
      session.end()
      for (const one of said) expect(one).toMatch(/"jsonrpc":"2\.0"/)
    }),
  )
  expect(readFileSync(BRIDGE, 'utf8')).not.toMatch(/console\./)
})

test('NEW LD-12: whatever a tool answers, the program gets content alone: words, and at most one picture', () => {
  const answer = fc.record(
    {
      text: fc.string(),
      png: fc.uint8Array({ minLength: 1 }).map((bytes) => Buffer.from(bytes)),
      failed: fc.constant(true as const),
      structuredContent: fc.object(),
    },
    { requiredKeys: ['text'] },
  )
  return fc.assert(
    fc.asyncProperty(answer, fc.boolean(), async ({ png, ...rest }, small) => {
      const said: { m?: { result?: { content?: { type: string }[] } } }[] = []
      const picture = png && (small ? { jpeg: png } : { png })
      const session = new McpSession(
        (frame) => said.push(frame as (typeof said)[number]),
        { tools: SCREEN_TOOLS, call: () => Promise.resolve({ ...rest, ...picture }) },
        undefined,
      )
      session.heard({ t: 'm', m: { id: 1, method: 'tools/call', params: { name: 'wait', arguments: {} } } }) // prettier-ignore
      await expect.poll(() => said.length, { interval: 1 }).toBeGreaterThan(0)
      const result = said.at(-1)!.m!.result!
      expect(Object.keys(result).filter((key) => key !== 'isError')).toEqual(['content'])
      expect(result.content!.map(({ type }) => type)).toEqual(png ? ['text', 'image'] : ['text'])
      session.end()
    }),
    { numRuns: 50 },
  )
})

test('who asks and never reads is cut off, and little of it stays in Score', async () => {
  const socket = await line.listen()
  let sessions = 0
  let ended = false
  const token = line.expectSession((send) => {
    sessions += 1
    const session = new McpSession(send, { tools: SCREEN_TOOLS, call: () => Promise.resolve({ text: '' }) }, undefined) // prettier-ignore
    return { heard: (frame) => session.heard(frame), end: () => void (ended = true) }
  })
  const client = net.connect(socket)
  client.on('error', () => undefined)
  client.pause()
  client.write(`${JSON.stringify({ t: 'hello', token })}\n`)
  await expect.poll(() => sessions).toBe(1)
  const before = process.memoryUsage().rss
  for (let n = 0; n < 60 && !ended; n += 1) {
    client.write(Array.from({ length: 500 }, (_, k) => `${JSON.stringify({ t: 'm', m: { id: n * 500 + k, method: 'tools/list' } })}\n`).join('')) // prettier-ignore
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await expect.poll(() => ended).toBe(true)
  expect(process.memoryUsage().rss - before).toBeLessThan(60 * 1024 * 1024)
  client.destroy()
})

test('who reads everything but asks without end is cut off too', () => {
  const session = new McpSession(() => undefined, { tools: [], call: () => Promise.resolve({ text: '' }) }, undefined) // prettier-ignore
  let heard = 0
  while (heard < 20_000 && session.heard({ t: 'm', m: { id: heard, method: 'ping' } })) heard += 1
  expect(heard).toBe(10_000)
})
