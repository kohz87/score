import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { UNREADABLE } from '../../../src/runtimes/score/providers/sdk-stream.ts'
import { checkCall } from '../../../src/runtimes/score/tools/check-call.ts'
import { ARGUMENTS_MAX_BYTES } from '../../../src/runtimes/score/tools/limits.ts'
import { nameTable } from '../../../src/runtimes/score/tools/names.ts'
import {
  ModelError,
  type ModelRequest,
  type OpaqueState,
  type ProviderKind,
  type ToolCall,
} from '../../../src/runtimes/score/types.ts'
import { ask, fixture, KINDS, read, serve, type REPLIES } from './shared.ts'

const TOOL = {
  name: 'read_file',
  description: 'Reads a file.',
  parameters: {
    type: 'object' as const,
    properties: { path: { type: 'string' as const } },
    required: ['path'],
  },
}
const SIGNATURE = 'made-up-signature'
type Messages = ModelRequest['messages']

const finishOf = async (kind: ProviderKind, body: Buffer, change: Partial<ModelRequest> = {}) => {
  const { events, error } = await read(kind, serve(body).fetch, { ask: change })
  expect(error).toBeNull()
  const last = events.at(-1)
  if (last?.kind !== 'finish') throw new Error('No finish')
  return last
}
const named = (kind: ProviderKind, name: (typeof REPLIES)[number]) => fixture(kind, `${name}.sse`)

/** One step as the builder makes it: the text, the calls and their results. */
const stepOf = (n: number, text: string, calls: readonly ToolCall[], result = 'ok'): Messages => [
  {
    role: 'assistant',
    parts: [
      ...(text === '' ? [] : [{ kind: 'text' as const, text }]),
      ...calls.map(({ name, args }, c) => ({
        kind: 'tool_call' as const,
        callId: `c${n}_${c + 1}`,
        name,
        args,
      })),
    ],
  },
  {
    role: 'tool',
    parts: calls.map((_, c) => ({
      kind: 'tool_result' as const,
      callId: `c${n}_${c + 1}`,
      ok: true,
      text: result,
    })),
  },
]

/** The body sent for these messages. */
async function sentBody(
  kind: ProviderKind,
  change: Partial<ModelRequest>,
  row: { id?: string } = {},
): Promise<string> {
  const served = serve(named(kind, 'text'))
  const { error } = await read(kind, served.fetch, { ask: change, row })
  expect(error).toBeNull()
  return String(served.sent[0]!.init.body)
}

describe.each(KINDS)('tools with %s', (kind) => {
  const note = { callId: 'call-1', name: 'read_file', args: { path: 'notes.md' } }

  test('one call, three at once, a call after text, and two calls with one id', async () => {
    for (const name of ['tool-call', 'text-and-call', 'reasoning-and-call'] as const)
      expect(await finishOf(kind, named(kind, name))).toMatchObject({
        reason: 'tool_calls',
        calls: [note],
      })
    const three = await finishOf(kind, named(kind, 'three-calls'))
    expect(three.calls).toEqual([
      note,
      { callId: 'call-2', name: 'search_files', args: { pattern: 'todo' } },
      { callId: 'call-3', name: 'shell', args: { command: 'ls -l && git status' } },
    ])
    const same = await finishOf(kind, named(kind, 'same-id'))
    expect(same.calls.map(({ args }) => args)).toEqual([{ path: 'notes.md' }, { path: 'plan.md' }])
  })

  test('`length` hands over no call, `stop` with a call counts as calls, and calls without one as a mistake', async () => {
    expect(await finishOf(kind, named(kind, 'calls-length'))).toMatchObject({
      reason: 'length',
      calls: [],
      state: null,
    })
    expect(await finishOf(kind, named(kind, 'stop-with-call'))).toMatchObject({
      reason: 'tool_calls',
      calls: [note],
    })
    const { events, error } = await read(kind, serve(named(kind, 'no-call')).fetch)
    // These two have no word of their own for "I made calls", so there is nothing to contradict.
    if (kind === 'google' || kind === 'openai')
      expect(events.at(-1)).toMatchObject({ reason: 'stop', calls: [] })
    else expect(error).toEqual(new ModelError('protocol'))
  })

  test('arguments that are not one JSON object stay a call that no tool runs; none at all are `{}` for every kind', async () => {
    const [bad] = (await finishOf(kind, named(kind, 'bad-arguments'))).calls
    expect(bad).toEqual({ callId: 'call-1', name: 'shell', args: UNREADABLE })
    const [none] = (await finishOf(kind, named(kind, 'empty-arguments'))).calls
    expect(none!.args).toEqual({})
    // It still runs nothing that needs some.
    expect(checkCall('shell', none!.args, nameTable(['shell'])).ok).toBe(false)
  })

  test('the second request has the tools, the call, its result and the reasoning, and nothing of the vendor’s own', async () => {
    const { state, calls } = await finishOf(kind, named(kind, 'reasoning-and-call'))
    const messages = [...ask().messages, ...stepOf(1, 'I will look.', calls, 'Good morning.')]
    const sent = JSON.parse(
      await sentBody(kind, { tools: [TOOL], messages, replay: state }),
    ) as object
    expect(sent).toEqual(JSON.parse(fixture(kind, 'second-request.json').toString()))
    for (const word of [
      'tool_choice',
      'toolConfig',
      'parallel_tool_calls',
      'eager_input_streaming',
    ])
      expect(JSON.stringify(sent)).not.toContain(word)
  })

  test('data of a step goes back at that step, also after a step without any', async () => {
    const first = await finishOf(kind, named(kind, 'reasoning-and-call'))
    const second = await finishOf(kind, named(kind, 'three-calls'), { replay: first.state })
    expect(second.state).not.toBeNull()
    const steps = [...stepOf(1, 'I will look.', first.calls), ...stepOf(2, '', second.calls)]
    const messages = [...ask().messages, ...steps]
    const body = await sentBody(kind, { messages, replay: second.state })
    const mark = kind === 'openai-compatible' ? 'The notes say it.' : SIGNATURE
    expect(body.split(mark)).toHaveLength(2)
    // Before the second step.
    expect(body.indexOf(mark)).toBeLessThan(body.indexOf('c2_1'))
    // A message that isn't what the model said any more goes without it.
    const changed = [...ask().messages, ...stepOf(1, 'I will [redacted].', first.calls)]
    const without = await sentBody(kind, { messages: changed, replay: first.state })
    expect(without).not.toContain(mark)
    expect(without).toContain('c1_1')
  })

  test('a name the model made up goes back in letters every vendor takes', async () => {
    const calls = [{ callId: 'x', name: 'orch.start now!', args: {} }]
    const body = await sentBody(kind, { messages: [...ask().messages, ...stepOf(1, '', calls)] })
    expect(body).toContain('"orch_start_now_"')
    expect(body).not.toContain('orch.start')
  })

  test('no key in a tool result reaches a request (13 #15)', async () => {
    const letters = fc.string({
      unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'),
      minLength: 36,
      maxLength: 36,
    })
    await fc.assert(
      fc.asyncProperty(letters, fc.string(), fc.string(), async (body, before, after) => {
        const key = `${'gh'}p_${body}`
        const calls = [note]
        const messages = [...ask().messages, ...stepOf(1, '', calls, `${before} ${key} ${after}`)]
        const sent = await sentBody(kind, { messages })
        expect(sent).not.toContain(key)
        expect(sent).toContain('[redacted]')
      }),
      { numRuns: 20 },
    )
  })
})

test('a vendor’s data goes only to the provider and model it came from, and no id of another (R3-8a)', async () => {
  const states = new Map<string, { state: OpaqueState | null; calls: ToolCall[] }>()
  const where = fc.record({
    kind: fc.constantFrom(...KINDS),
    id: fc.constantFrom('one', 'two'),
    model: fc.constantFrom('m-1', 'm-2'),
  })
  let same = 0
  await fc.assert(
    fc.asyncProperty(where, where, async (from, to) => {
      // A row has one kind.
      const [fromId, toId] = [`${from.kind}-${from.id}`, `${to.kind}-${to.id}`]
      const key = `${fromId} ${from.model}`
      if (!states.has(key)) {
        const { events } = await read(
          from.kind,
          serve(named(from.kind, 'reasoning-and-call')).fetch,
          {
            ask: { model: from.model },
            row: { id: fromId },
          },
        )
        const end = events.at(-1)
        if (end?.kind !== 'finish') throw new Error('No finish')
        states.set(key, end)
      }
      const { state, calls } = states.get(key)!
      expect(state).toMatchObject({ providerId: fromId, model: from.model })
      const messages = [...ask().messages, ...stepOf(1, 'I will look.', calls)]
      const body = await sentBody(
        to.kind,
        { model: to.model, messages, replay: state },
        { id: toId },
      )
      const own = fromId === toId && from.model === to.model
      if (own) same += 1
      const mark = from.kind === 'openai-compatible' ? 'The notes say it.' : SIGNATURE
      expect(body.includes(mark)).toBe(own)
      if (!own) expect(body).not.toContain('rs-1')
      expect(body).not.toMatch(/call-1|fc-\d|msg-1/)
      expect(body).toContain('c1_1')
    }),
    { numRuns: 200 },
  )
  expect(same).toBeGreaterThan(3)
})

test('a call that never ended is noticed, also when another one has the same id', async () => {
  const events = named('openai', 'same-id').toString().split('\n\n')
  const at = (type: string, index: number) =>
    events.find(
      (event) => event.includes(`event: ${type}\n`) && event.includes(`"output_index":${index}`),
    )!
  const added = 'response.output_item.added'
  const body = [
    events[0],
    events[1],
    at(added, 0),
    at(added, 1),
    at('response.output_item.done', 0),
  ]
  const cut = [...body, events.at(-2), ''].join('\n\n')
  const { events: seen, error } = await read('openai', serve(Buffer.from(cut)).fetch)
  expect([seen, error]).toEqual([[], new ModelError('protocol')])
})

test('data that Score did not make is not sent, whatever it says about itself', async () => {
  const calls = [{ callId: 'x', name: 'read_file', args: {} }]
  const forged = { providerId: 'made-up', model: 'made-up-model', data: { steps: [SIGNATURE] } }
  const messages = [...ask().messages, ...stepOf(1, '', calls)]
  expect(await sentBody('anthropic', { messages, replay: forged })).not.toContain(SIGNATURE)
})

/** A whole, well-ended reply with one call that has exactly this text as its arguments. */
function replyWith(kind: Exclude<ProviderKind, 'google'>, input: string): Buffer {
  const body = named(kind, 'cut-arguments').toString()
  const text = JSON.stringify(input)
  const put = (pattern: RegExp, by: string) => (all: string) => {
    expect(all).toMatch(pattern)
    return all.replace(pattern, () => by)
  }
  const string = '"(?:[^"\\\\]|\\\\.)*"'
  if (kind === 'openai')
    return Buffer.from(
      put(
        new RegExp(`"arguments":${string}\\},"sequence_number":5`),
        `"arguments":${text}},"sequence_number":5`,
      )(body),
    )
  if (kind === 'openai-compatible')
    return Buffer.from(
      put(new RegExp(`\\{"arguments":"\\{${string.slice(1)}`), `{"arguments":${text}`)(body),
    )
  const first = put(
    new RegExp(`"partial_json":"\\{${string.slice(1)}`),
    `"partial_json":${text}`,
  )(body)
  return Buffer.from(put(new RegExp(`"partial_json":"\\\\"notes"`), '"partial_json":""')(first))
}

test('arguments cut in the middle never become a shorter command, also when the reply ends well (13 #30)', async () => {
  const args = fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 2 }), {
    minKeys: 1,
  })
  const kinds = ['anthropic', 'openai', 'openai-compatible'] as const
  let whole = 0
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...kinds),
      args,
      fc.option(fc.nat()),
      async (kind, value, place) => {
        const text = JSON.stringify(value)
        const length = place === null ? text.length : 1 + (place % text.length)
        const [call] = (await finishOf(kind, replyWith(kind, text.slice(0, length)))).calls
        if (length < text.length) {
          expect(call!.args).toBe(UNREADABLE)
          return
        }
        whole += 1
        // What the gate could never take is refused here already.
        if (call!.args !== UNREADABLE) expect(call!.args).toEqual(JSON.parse(text))
      },
    ),
    { numRuns: 200 },
  )
  expect(whole).toBeGreaterThan(10)
})

test('arguments that are no object, too long, too deep or not whole characters are unreadable', async () => {
  const cases: [string, boolean][] = [
    ['{}', true],
    ['', true],
    [' \n', true],
    ['{"a":[1,null,"x"]}', true],
    ['[]', false],
    ['null', false],
    ['"ls"', false],
    ['1', false],
    ['{"a":1}{"b":2}', false],
    ['{"a":"\\ud800"}', false],
    ['{"__proto__":{"a":1}}', false],
    [`{"a":${'['.repeat(5000)}${']'.repeat(5000)}}`, false],
    [`{"a":"${'x'.repeat(ARGUMENTS_MAX_BYTES - 8)}"}`, true],
    [`{"a":"${'x'.repeat(ARGUMENTS_MAX_BYTES - 7)}"}`, false],
    [`{"a":"${'é'.repeat(ARGUMENTS_MAX_BYTES / 2)}"}`, false],
  ]
  for (const [text, good] of cases) {
    const [call] = (await finishOf('openai-compatible', replyWith('openai-compatible', text))).calls
    expect([text.slice(0, 30), call!.args !== UNREADABLE]).toEqual([text.slice(0, 30), good])
  }
})

test('no tool runs with unreadable arguments, not even one of a server that would take these fields (R3-8c)', () => {
  const mcp = { serverId: 's', name: 't', address: 'https://tools.invalid/mcp', toolDigest: 'd' }
  const table = nameTable(['shell', 'web_fetch', 'orch.start', mcp])
  for (const name of ['shell', 'web_fetch', 'orch_start', table.toModel(mcp)!]) {
    expect(checkCall(name, UNREADABLE, table).ok).toBe(false)
    expect(name.includes('_') && checkCall(name, { kind: 'unreadable' }, table).ok).toBe(
      name === 'orch_start' || name.startsWith('mcp_'),
    )
  }
})
