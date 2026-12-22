import { expect, test } from 'vitest'
import {
  FakeProvider,
  scriptFor,
  type FakeScripts,
  type FakeStep,
} from '../../src/runtimes/score/fake-provider.ts'
import { presetOf, PRESETS } from '../../src/runtimes/score/presets.ts'
import { sentenceOf } from '../../src/runtimes/score/sentences.ts'
import {
  LIMITS,
  MODEL_ERROR_CODES,
  ModelError,
  TurnError,
  type ModelEvent,
  type ModelRequest,
  type TurnErrorCode,
} from '../../src/runtimes/score/types.ts'
import { addressProblem } from '../../src/net/guarded-fetch.ts'

const ask = (text = 'hello', signal = new AbortController().signal): ModelRequest => ({
  model: 'fake-large',
  system: '',
  messages: [{ role: 'user', parts: [{ kind: 'text', text }] }],
  tools: [],
  maxOutputTokens: LIMITS.maxOutputTokens,
  effort: null,
  signal,
  replay: null,
})
const sleep = async () => {}
const hi: FakeStep = { event: { kind: 'text', text: 'hi' } }
async function play(provider: FakeProvider, request = ask()) {
  const events: ModelEvent[] = []
  try {
    for await (const event of provider.stream(request)) events.push(event)
    return { events, error: null }
  } catch (error) {
    return { events, error }
  }
}
const once = (steps: FakeStep[]) => play(new FakeProvider([steps], { sleep }))

test('every code has a sentence of its own words, and it is a whole one', () => {
  const others = {
    output_limit: 1,
    turn_timeout: 1,
    spend_cap: 1,
    spend_unknown: 1,
    no_key: 1,
    provider_removed: 1,
    interrupted: 1,
    step_limit: 1,
    not_allowed: 1,
  } satisfies Record<Exclude<TurnErrorCode, (typeof MODEL_ERROR_CODES)[number]>, 1>
  const codes = [...MODEL_ERROR_CODES, ...(Object.keys(others) as TurnErrorCode[])]
  expect(codes).toHaveLength(22)
  for (const code of codes) expect(sentenceOf(code)).toMatch(/^[A-Z].*\.$/)
  expect(sentenceOf('turn_timeout')).toContain(`${LIMITS.turnMs / 60_000} minutes`)
})

test('an error has a code and no place for what a vendor said', () => {
  const error = new ModelError('rate_limit', { status: 429, retryAfterMs: 5 })
  expect({ ...error }).toEqual({ answered: false, name: 'ModelError', code: 'rate_limit', status: 429, retryAfterMs: 5 }) // prettier-ignore
  expect(new ModelError('auth')).toMatchObject({ status: null, retryAfterMs: null })
  for (const each of [error, new TurnError('no_key')]) expect('cause' in each).toBe(false)
})

test('each step does what it says, and every request is kept as it was', async () => {
  const end: ModelEvent = { kind: 'finish', reason: 'stop', calls: [], usage: null, state: null }
  expect(await once([hi, { wait: 5 }, { event: end }])).toEqual({
    events: [{ kind: 'text', text: 'hi' }, end],
    error: null,
  })
  expect((await once([hi, { cut: true }])).error).toMatchObject({
    code: 'incomplete',
    status: null,
  })
  expect((await once([{ fail: 'rate_limit', retryAfterMs: 7 }])).error).toMatchObject({
    code: 'rate_limit',
    status: 429,
    retryAfterMs: 7,
  })
  // Inside a reply an error has no status of its own.
  expect((await once([hi, { fail: 'overloaded' }])).error).toMatchObject({ status: null })
  expect(await once([hi])).toMatchObject({ events: [{ kind: 'text' }], error: null })

  const provider = new FakeProvider([[hi], [hi]], { sleep })
  const request = ask('first')
  await play(provider, request)
  request.messages.push({ role: 'assistant', parts: [] })
  await play(provider, request)
  expect(provider.requests.map((kept) => kept.messages.length)).toEqual([1, 2])
  expect((await play(provider)).error).toMatchObject({
    message: 'FakeProvider has no script for request 3',
  })
})

test("a stop ends every kind of step with the caller's own reason", async () => {
  const reason = new Error('stopped by the person')
  const scripts: FakeScripts = [[{ hang: true }], [{ wait: 60_000 }], [hi, hi]]
  const provider = new FakeProvider(scripts)
  for (let i = 0; i < 3; i++) {
    const stop = new AbortController()
    const done = play(provider, ask('x', stop.signal))
    stop.abort(reason)
    expect((await done).error).toBe(reason)
  }
  await expect(provider.listModels(AbortSignal.abort(reason))).rejects.toBe(reason)
})

test('fake mode: each word, the last one counting, and a rate limit that lets the second try through', async () => {
  const provider = () => new FakeProvider(undefined, { sleep })
  const good = await play(provider())
  expect(good.events.at(-1)).toMatchObject({ kind: 'finish', usage: { reportedUsd: null } })
  expect((await play(provider(), ask('[fake:no-usage]'))).events.at(-1)).toMatchObject({ usage: null }) // prettier-ignore
  const cut = await play(provider(), ask('[fake:slow] quoted, now [fake:cut]'))
  expect([cut.events.length, cut.error]).toMatchObject([1, { code: 'incomplete' }])
  const limited = provider()
  expect((await play(limited, ask('[fake:rate-limit]'))).error).toMatchObject({
    code: 'rate_limit',
  })
  expect((await play(limited, ask('[fake:rate-limit]'))).error).toBeNull()
  expect(scriptFor('[fake:slow]').filter((step) => 'wait' in step).length).toBeGreaterThan(5)
  expect(await provider().listModels(new AbortController().signal)).toHaveLength(2)
})

test('presets: each has its own id and a usable address, and is found only by its kind and address together', () => {
  expect(PRESETS.map((preset) => preset.id)).toEqual(['anthropic', 'openai', 'google', 'openrouter', 'nanogpt', 'xai']) // prettier-ignore
  for (const preset of PRESETS) {
    const { origin } = new URL(preset.baseUrl)
    expect(addressProblem(preset.baseUrl, false)).toBeNull()
    expect(presetOf(preset.kind, origin)).toBe(preset)
    expect(presetOf(preset.kind, `${origin}:444`)).toBeNull()
  }
  expect(presetOf('openai-compatible', 'https://api.openai.com')).toBeNull()
})

test('fake mode with tools: a call when the tool is there, words when it is not, and words after the result', async () => {
  const shell = { name: 'shell', description: '', parameters: {} }
  const lead = ['orch_plan', 'orch_assign', 'orch_finish'].map((name) => ({ ...shell, name }))
  const answer = async (request: ModelRequest) => {
    const { events } = await play(new FakeProvider(undefined, { sleep }), request)
    const end = events.at(-1)!
    const text = events.map((event) => (event.kind === 'text' ? event.text : '')).join('')
    return { text, calls: end.kind === 'finish' ? end.calls : [] }
  }
  for (const [word, command] of [
    ['tool', 'ls'],
    ['dangerous', 'rm -rf build'],
  ]) {
    const request = { ...ask(`[fake:slow] quoted, now [fake:${word}]`), tools: [shell] }
    const { calls } = await answer(request)
    expect(calls).toMatchObject([{ name: 'shell', args: { command } }])
    expect(await answer({ ...request, tools: [] })).toMatchObject({
      text: 'I have no tool for commands here.',
      calls: [],
    })
    const result = {
      kind: 'tool_result',
      callId: calls[0]!.callId,
      ok: true,
      text: 'a.txt',
    } as const
    request.messages.push({ role: 'tool', parts: [result] })
    expect(await answer(request)).toEqual({ text: 'The command ran: a.txt', calls: [] })
  }
  const begin = { ...ask('[fake:lead]\nAllowed agents: builder, reviewer.'), tools: lead }
  expect((await answer(begin)).calls.map((call) => call.name)).toEqual(['orch_plan', 'orch_assign'])
  const receipt = { kind: 'tool_result', callId: 'x', ok: true } as const
  begin.messages.push({
    role: 'tool',
    parts: [
      { ...receipt, text: '{}' },
      { ...receipt, text: '{"result":{"stepId":"s1"}}' },
    ],
  })
  expect((await answer(begin)).calls).toMatchObject([
    { name: 'orch_assign', args: { agent: 'reviewer', after: ['s1'] } },
  ])
  const steps = (status: string) => ({
    ...ask(`[fake:lead]\n- s1 [${status}] agent=builder`),
    tools: lead,
  })
  expect(await answer(steps('queued'))).toMatchObject({ calls: [] })
  expect((await answer(steps('done'))).calls).toMatchObject([
    { name: 'orch_finish', args: { outcome: 'success' } },
  ])
  expect((await answer({ ...steps('done'), tools: [] })).calls).toEqual([])
})

test('fake mode with memory, skills, helpers and a full window (RT.R4-9): what is asked for, only with the tool for it', async () => {
  const tools = ['remember', 'load_skill', 'delegate', 'shell'].map((name) => ({
    ...{ name, description: '', parameters: {} },
  }))
  const callsOf = async (text: string, offered = tools) => {
    const { events } = await play(new FakeProvider(undefined, { sleep }), {
      ...ask(text),
      tools: offered,
    })
    return events.flatMap((event) =>
      event.kind === 'finish' ? event.calls.map(({ name, args }) => ({ name, args })) : [],
    )
  }
  expect(await callsOf('[fake:remember Ships on Friday]')).toEqual([
    { name: 'remember', args: { text: 'Ships on Friday', about: 'work' } },
  ])
  expect(await callsOf('[fake:skill notes]')).toEqual([
    { name: 'load_skill', args: { name: 'notes' } },
  ])
  const goals = (word: string) => ({
    tasks: [{ goal: `Part 1 [fake:${word}]` }, { goal: 'Part 2 [fake:tool]' }],
  })
  expect(await callsOf('[fake:delegate 2]')).toEqual([{ name: 'delegate', args: goals('tool') }])
  expect(await callsOf('[fake:delegate-asks 2]')).toEqual([
    { name: 'delegate', args: goals('dangerous') },
  ])
  for (const word of ['remember x', 'skill notes', 'delegate 2'])
    expect(await callsOf(`[fake:${word}]`, [])).toEqual([])

  const full = new FakeProvider(undefined, { sleep })
  expect((await play(full, ask('[fake:full]'))).error).toMatchObject({ code: 'context_full' })
  expect((await play(full, ask('[fake:full]'))).error).toBeNull()
})

test('the words by which fake mode knows a request for a summary are those of the real one', async () => {
  const { readFileSync } = await import('node:fs')
  const source = (name: string) =>
    readFileSync(new URL(`../../src/runtimes/score/${name}`, import.meta.url), 'utf8')
  const begins = /SUMMARY_TASK = '([^']+)'/.exec(source('fake-provider.ts'))![1]!
  expect(source('compact.ts')).toContain(begins)
})
