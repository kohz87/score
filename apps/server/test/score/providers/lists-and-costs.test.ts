import { describe, expect, test } from 'vitest'
import { createProvider } from '../../../src/runtimes/score/providers/create.ts'
import { reportedUsd } from '../../../src/runtimes/score/providers/reported-cost.ts'
import { ModelError } from '../../../src/runtimes/score/types.ts'
import { fixture, KEY, keysWith, KINDS, read, rowOf, serve } from './shared.ts'

const signal = new AbortController().signal
const LIST = {
  anthropic: ['/models?limit=1000', 'x-api-key'],
  google: ['/models?pageSize=1000', 'x-goog-api-key'],
  openai: ['/models', 'authorization'],
  'openai-compatible': ['/models', 'authorization'],
} as const

describe.each(KINDS)('models of %s', (kind) => {
  const list = (served: ReturnType<typeof serve>, stop = signal) =>
    createProvider(rowOf(kind), { keys: keysWith(KEY), fetch: served.fetch }).listModels(stop)

  test('names, labels, and a context length only when the answer has one', async () => {
    const served = serve(fixture(kind, 'models.json'))
    const slash = kind === 'openai-compatible' ? '/' : '-'
    expect(await list(served)).toEqual([
      {
        model: `made-up${slash}large`,
        label: kind === 'openai' ? 'made-up-large' : 'Made-up Large',
        contextTokens: kind === 'openai' ? null : 200_000,
      },
      { model: `made-up${slash}small`, label: `made-up${slash}small`, contextTokens: null },
    ])
    const [path, header] = LIST[kind]
    const { url, init } = served.sent[0]!
    expect([url, init.redirect]).toEqual([`${rowOf(kind).baseUrl}${path}`, 'error'])
    const holding = [...new Headers(init.headers)].filter(([, text]) => text.includes(KEY))
    expect(holding.map(([name]) => name)).toEqual([header])
  })

  test('at most 2000 names of at most 200 characters, each once', async () => {
    const names = [
      'a'.repeat(201),
      '',
      'twice',
      'twice',
      ...Array.from({ length: 3000 }, (_, i) => `m${i}`),
    ]
    const entries = names.map((name) => ({
      id: name,
      name: `models/${name}`,
      display_name: 'x'.repeat(201),
    }))
    const served = serve(Buffer.from(JSON.stringify({ data: entries, models: entries })))
    const found = await list(served)
    expect(found).toHaveLength(2000)
    expect(found.slice(0, 2).map(({ model }) => model)).toEqual(['twice', 'm0'])
    expect(found.every(({ label }) => label.length <= 200)).toBe(true)
  })

  test('an error, a strange answer and a stop', async () => {
    const refused = serve(fixture(kind, 'auth.json'), { status: 401 })
    await expect(list(refused)).rejects.toEqual(new ModelError('auth', { status: 401 }))
    for (const odd of ['', '<html>', '[]', 'null', '{"data":7,"models":7}'])
      await expect(list(serve(Buffer.from(odd)))).rejects.toEqual(new ModelError('protocol'))
    const reason = new Error('stopped')
    await expect(list(serve([]), AbortSignal.abort(reason))).rejects.toBe(reason)
  })
})

const all = { xai: true, nanogpt: true }

test('a reported cost is a number in USD or nothing', () => {
  const costs = [0, 0.25, -1, Infinity, NaN, '0.25', null, undefined]
  const right = [0, 0.25, null, null, null, null, null, null]
  expect(costs.map((cost) => reportedUsd('openrouter', { usage: { cost }, extra: null }))).toEqual(
    right,
  )
  const pricing = (cost: unknown, currency = 'USD') => ({
    usage: null,
    extra: { x_nanogpt_pricing: { cost, currency } },
  })
  expect(costs.map((cost) => reportedUsd('nanogpt', pricing(cost), all))).toEqual(right)
  expect(reportedUsd('nanogpt', pricing(0.25, 'XNO'), all)).toBeNull()
  const ticks = { usage: { cost_in_usd_ticks: 2_500_000_000 }, extra: null }
  expect(reportedUsd('xai', ticks, all)).toBe(0.25)
  expect(reportedUsd(null, { usage: { cost: 1 }, extra: null })).toBeNull()
})

test('OpenRouter’s fee for a call on the person’s own key is not what the call cost', () => {
  const usage = { cost: 0.01, is_byok: true }
  expect(reportedUsd('openrouter', { usage, extra: null })).toBeNull()
})

test('xAI and NanoGPT count for nothing until real replies were recorded', () => {
  expect(reportedUsd('xai', { usage: { cost_in_usd_ticks: 1 }, extra: null })).toBeNull()
  const extra = { x_nanogpt_pricing: { cost: 1, currency: 'USD' } }
  expect(reportedUsd('nanogpt', { usage: null, extra })).toBeNull()
})

test('OpenRouter’s cost comes with the usage; the same field at a typed address does not count', async () => {
  const body = fixture('openai-compatible', 'text.sse')
    .toString()
    .replace('"usage":{', '"usage":{"cost":0.0125,')
  const cost = async (baseUrl: string) => {
    const row = { baseUrl, origin: new URL(baseUrl).origin }
    const { events } = await read('openai-compatible', serve(Buffer.from(body)).fetch, { row })
    const end = events.at(-1)
    return end?.kind === 'finish' ? end.usage?.reportedUsd : undefined
  }
  expect(await cost('https://openrouter.ai/api/v1')).toBe(0.0125)
  expect(await cost('https://models.invalid/v1')).toBeNull()
  // NanoGPT's own field is kept on the way, and still counts for nothing.
  expect(await cost('https://nano-gpt.com/api/v1')).toBeNull()
})
