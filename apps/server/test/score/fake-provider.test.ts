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
  } satisfies Record<Exclude<TurnErrorCode, (typeof MODEL_ERROR_CODES)[number]>, 1>
  const codes = [...MODEL_ERROR_CODES, ...(Object.keys(others) as TurnErrorCode[])]
  expect(codes).toHaveLength(20)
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
