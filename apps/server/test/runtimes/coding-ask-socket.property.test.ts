import fc from 'fast-check'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  MAX_FRAME_BYTES,
  MAX_OPEN_QUESTIONS,
  MAX_QUESTIONS,
  type AskAnswer,
  type AskedQuestion,
} from '../../src/runtimes/coding/asks/ask-session.ts'
import { AskSocket } from '../../src/runtimes/coding/asks/ask-socket.ts'

// Invariant NEW CC-11d: the line for questions takes a question from the one launch it was made for, and nothing else.

let dir: string
let line: AskSocket
let path: string
let asked: AskedQuestion[]
const errors: unknown[] = []
const yes = (question: AskedQuestion): Promise<AskAnswer> => {
  asked.push(question)
  return Promise.resolve({ behavior: 'allow' })
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-line-'))
  asked = []
  errors.length = 0
  line = new AskSocket({ runtimeDir: dir, helloMs: 300, onError: (error) => errors.push(error) })
  path = await line.listen()
})
afterEach(() => {
  line.close()
  rmSync(dir, { recursive: true, force: true })
  expect(errors).toEqual([])
})

/** Sends the pieces and collects what comes back until the line is cut, or `ms` after the last one. */
function talk(pieces: readonly (string | Buffer)[], ms = 40) {
  return new Promise<{ said: string; cut: boolean }>((resolve) => {
    const socket = net.connect(path)
    let said = ''
    socket.on('data', (chunk) => (said += chunk.toString()))
    socket.on('error', () => undefined)
    socket.on('close', () => resolve({ said, cut: true }))
    socket.on('connect', () => {
      for (const piece of pieces) if (!socket.destroyed) socket.write(piece)
      setTimeout(() => {
        resolve({ said, cut: socket.destroyed })
        socket.destroy()
      }, ms)
    })
  })
}
const hello = (token: string) => `${JSON.stringify({ t: 'hello', token })}\n`
const ask = (n: number, over: object = {}) =>
  `${JSON.stringify({ t: 'ask', n, tool: 'Bash', use: `toolu_${n}`, input: { command: 'x' }, ...over })}\n`

test('only the user can open the line, and it goes with its folder', () => {
  expect(statSync(path).mode & 0o777).toBe(0o600)
  expect(statSync(dirname(path)).mode & 0o777).toBe(0o700)
  line.close()
  expect(existsSync(dirname(path))).toBe(false)
})

test('the right token asks once; a second connection with it is cut', async () => {
  const token = line.expect(yes)
  const first = await talk([hello(token) + ask(1)])
  expect(first.said).toBe('{"t":"ok"}\n{"t":"answer","n":1,"behavior":"allow"}\n')
  expect(await talk([hello(token), ask(2)])).toEqual({ said: '', cut: true })
  expect(asked).toHaveLength(1)
})

test('a token of a launch that is over, of nobody or of another line asks nothing', async () => {
  const over = line.expect(yes)
  line.forget(over)
  const other = new AskSocket({ runtimeDir: dir })
  const foreign = other.expect(yes)
  for (const token of [over, foreign, '', 'x'.repeat(200), 'x'.repeat(5_000)])
    expect(await talk([hello(token), ask(1)]), token.slice(0, 9)).toEqual({ said: '', cut: true })
  other.close()
  expect(asked).toEqual([])
})

test('who says nothing is cut, and too many of them don’t keep the right one out for long', async () => {
  const strangers = Array.from({ length: 30 }, () => talk([], 1_000))
  expect((await Promise.all(strangers)).every((one) => one.cut)).toBe(true)
  const token = line.expect(yes)
  expect((await talk([hello(token) + ask(1)])).said).toContain('allow')
})

test('garbage in any pieces never asks, answers or throws', async () => {
  const words = fc.oneof(
    fc.string(),
    fc.json(),
    // The words somebody would try who wants to answer, list or change a question.
    fc
      .constantFrom('answer', 'allow', 'list', 'cards', 'decide', 'hello', 'ok', 'end')
      .map((t) => JSON.stringify({ t, n: 1, behavior: 'allow', approvalId: 'x', choice: 'once' })),
    fc.record({ t: fc.constant('ask'), n: fc.anything(), tool: fc.anything() }).map((v) => {
      try {
        return JSON.stringify(v)
      } catch {
        return '{'
      }
    }),
  )
  await fc.assert(
    fc.asyncProperty(
      fc.array(words, { minLength: 1, maxLength: 5 }),
      fc.boolean(),
      async (all, known) => {
        asked = []
        const token = line.expect(yes)
        // It comes back as soon as the line is cut, so a busy computer has the time it needs.
        const cuts = all.some((word) => word.trim() !== '' || !known)
        const { said, cut } = await talk(
          [known ? hello(token) : '', ...all.map((w) => `${w}\n`)],
          cuts ? 5_000 : 15,
        )
        expect(asked).toEqual([])
        // A line that is cut at once may lose the greeting.
        expect(known ? ['', '{"t":"ok"}\n'] : ['']).toContain(said)
        if (cuts) expect(cut).toBe(true)
        line.forget(token)
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)

test('a question that is too large cuts the line; the same number twice does too', async () => {
  const large = line.expect(yes)
  const over = await talk([hello(large), ask(1, { input: 'x'.repeat(MAX_FRAME_BYTES) })], 300)
  expect(over).toEqual({ said: '{"t":"ok"}\n', cut: true })
  expect(asked).toEqual([])
  const twice = line.expect(yes)
  expect((await talk([hello(twice), ask(1), ask(1)])).cut).toBe(true)
  expect(asked).toHaveLength(1)
})

test('there is a limit to how many wait at once and to how many a turn asks', async () => {
  const token = line.expect((question) => {
    asked.push(question)
    return new Promise(() => undefined)
  })
  const many = Array.from({ length: MAX_OPEN_QUESTIONS + 3 }, (_, i) => ask(i + 1))
  const { said } = await talk([hello(token), ...many], 100)
  expect(asked).toHaveLength(MAX_OPEN_QUESTIONS)
  expect(said.match(/Too many questions/g)).toHaveLength(3)
  asked = []
  const all = line.expect(yes)
  const socket = net.connect(path)
  let heard = ''
  socket.on('data', (chunk) => (heard += chunk.toString()))
  socket.write(hello(all))
  for (let n = 1; n <= MAX_QUESTIONS + 2; n += 1) {
    socket.write(ask(n))
    await vi.waitFor(() => expect(heard).toContain(`"n":${n},`), { interval: 1 })
  }
  socket.destroy()
  expect(asked).toHaveLength(MAX_QUESTIONS)
})

// ---- the bridge, as the program starts it ----
const BRIDGE = fileURLToPath(
  new URL('../../src/runtimes/coding/asks/ask-bridge.mjs', import.meta.url),
)
function bridge(ticket: unknown) {
  const file = join(dir, `ticket-${Math.random()}.json`)
  writeFileSync(file, JSON.stringify(ticket))
  const child = spawn(process.execPath, [BRIDGE, file], { stdio: ['pipe', 'pipe', 'pipe'] })
  const messages: { id?: unknown; result?: { content?: { text: string }[] } }[] = []
  let text = ''
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
  child.stdout.on('data', (chunk: Buffer) => {
    const lines = (text + chunk.toString()).split('\n')
    text = lines.pop()!
    for (const one of lines) messages.push(JSON.parse(one) as (typeof messages)[number])
  })
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
  return {
    send,
    raw: (value: string) => child.stdin.write(value),
    call: (id: number, input: unknown = { command: 'x' }) =>
      send({
        ...{ jsonrpc: '2.0', id, method: 'tools/call', later: 'an unknown field' },
        params: {
          name: 'ask',
          arguments: { tool_name: 'Bash', input, tool_use_id: `toolu_${id}`, more: 1 },
          _meta: { 'claudecode/toolUseId': `toolu_${id}`, progressToken: 2 },
        },
      }),
    async answer(id: unknown) {
      await vi.waitFor(() => expect(messages.some((one) => one.id === id)).toBe(true), {
        timeout: 5_000,
      })
      return messages.find((one) => one.id === id)!.result!
    },
    decision(id: number) {
      return this.answer(id).then((r) => JSON.parse(r.content![0]!.text) as AskAnswer)
    },
    async end() {
      child.stdin.end()
      await new Promise((resolve) => child.once('exit', resolve))
      expect(stderr).toBe('')
    },
  }
}

test('the bridge speaks as 2.1.355 did, and passes a question on and the answer back', async () => {
  const one = bridge({ socket: path, token: line.expect(yes) })
  one.send({ jsonrpc: '2.0', id: 'discover-1', method: 'server/discover', params: {} })
  expect(await one.answer('discover-1')).toEqual({})
  one.send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25' },
  })
  expect(await one.answer(1)).toMatchObject({ protocolVersion: '2025-11-25' })
  one.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  one.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  expect(await one.answer(2)).toMatchObject({ tools: [{ name: 'ask' }] })
  one.raw('not json\n[]\nnull\n')
  one.call(3)
  expect((await one.answer(3)).content).toEqual([{ type: 'text', text: '{"behavior":"allow"}' }])
  expect(asked).toEqual([{ tool: 'Bash', toolUseId: 'toolu_3', input: { command: 'x' } }])
  one.call(4, { content: 'x'.repeat(MAX_FRAME_BYTES) })
  expect(await one.decision(4)).toMatchObject({ behavior: 'deny' })
  one.call(5)
  expect(await one.decision(5)).toEqual({ behavior: 'allow' })
  await one.end()
})

test('without Score, or once it is gone, the bridge says no', async () => {
  const nowhere = bridge({ socket: join(dir, 'nothing.sock'), token: 'x' })
  nowhere.call(1)
  expect(await nowhere.decision(1)).toMatchObject({ behavior: 'deny' })
  await nowhere.end()
  const stranger = bridge({ socket: path, token: 'wrong' })
  stranger.call(1)
  expect(await stranger.decision(1)).toMatchObject({ behavior: 'deny' })
  await stranger.end()
  let signal: AbortSignal | undefined
  const token = line.expect((question, over) => {
    asked.push(question)
    signal = over
    return new Promise(() => undefined)
  })
  const left = bridge({ socket: path, token })
  left.call(1)
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  left.call(2)
  left.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } })
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  await vi.waitFor(() => expect(signal!.aborted).toBe(true))
  line.close()
  expect(await left.decision(1)).toMatchObject({ behavior: 'deny' })
  left.call(3)
  expect(await left.decision(3)).toMatchObject({ behavior: 'deny' })
  await left.end()
})
