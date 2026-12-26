import {
  CreateModelProviderRequestSchema,
  EngineSchema,
  ModelKeyProblemSchema,
  ModelPricingSchema,
  ModelProviderKindSchema,
  ModelProviderSchema,
  type ModelProvider,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  canAnswer,
  endpointRequest,
  hasListPrices,
  heldLine,
  idFromName,
  joinNames,
  KIND_LABELS,
  keyState,
  PRESETS,
  pricesLine,
  pricingChoices,
  programState,
  readersLine,
  readersMark,
  scoreEngineState,
  typedTokens,
  typedUsd,
} from './providers-model.ts'
import { provider, reader } from './providers-test-utils.tsx'

const problems = [null, ...ModelKeyProblemSchema.options]
const keys: ModelProvider['key'][] = [
  null,
  ...ModelProviderSchema.shape.key
    .unwrap()
    .shape.source.options.map((source) => ({ source, last4: 'wxyz' })),
]

test('every kind, key source and key problem has its words, and only a key Score holds has a button', () => {
  const said: Record<string, unknown> = {}
  for (const kind of ModelProviderKindSchema.options) {
    expect(KIND_LABELS[kind], kind).toBeTruthy()
    for (const key of keys)
      for (const keyProblem of problems) {
        // The contract: a problem is set only while there is no key.
        if (key && keyProblem) continue
        const state = keyState(provider({ kind, key, keyProblem }))
        said[`${key?.source ?? 'none'} ${keyProblem ?? '-'}`] = [state.text, state.action]
        expect(state.tone).toBe(key ? 'ok' : keyProblem ? 'warn' : 'off')
        expect(canAnswer({ key, keyProblem, local: false })).toBe(key !== null)
        expect(canAnswer({ key, keyProblem, local: true })).toBe(key !== null || !keyProblem)
      }
  }
  expect(said).toEqual({
    'none -': ['No key', 'Add key'],
    'none unreadable': ['Add this key again', 'Add key again'],
    'none env_other_origin': ['The key from the environment is for another address', null],
    'none env_no_origin': [
      'The key from the environment doesn’t say which address it is for',
      null,
    ],
    'stored -': ['Key …wxyz', 'Change key'],
    'environment -': ['Key …wxyz, from the environment', null],
  })
})

test('what the Score engine needs next, for every number of endpoints and keys', () => {
  const stored = provider({ key: { source: 'stored', last4: 'wxyz' } })
  expect(scoreEngineState(undefined).text).toBe('Couldn’t check')
  expect(scoreEngineState([]).text).toBe('Needs an endpoint')
  expect(scoreEngineState([provider()]).text).toBe('Needs a key')
  expect(scoreEngineState([provider({ local: true })]).text).toBe('Ready')
  expect(scoreEngineState([provider(), stored])).toEqual({ text: 'Ready', tone: 'ok' })
})

test('a program is only ever called installed: Score doesn’t know whether it is signed in', () => {
  const states = ['ready', 'untested_version', 'not_installed', 'not_supported'] as const
  expect(states.map((state) => programState({ state }).text)).toEqual([
    'Installed',
    'Ready, newer than tested',
    'Not installed',
    'Turned off',
  ])
  expect(programState(undefined).text).toBe('Couldn’t check')
})

test('a list of prices is offered only at an address the list knows, Free only for a local server', () => {
  for (const { kind, baseUrl } of PRESETS) expect(hasListPrices(kind, baseUrl)).toBe(true)
  expect(hasListPrices('openai', 'https://api.openai.com.example.com/v1')).toBe(false)
  expect(hasListPrices('anthropic', 'https://api.openai.com/v1')).toBe(false)
  for (const kind of ModelProviderKindSchema.options)
    for (const baseUrl of ['', 'nonsense', 'https://models.example.com', PRESETS[0]!.baseUrl])
      for (const local of [true, false]) {
        const choices = pricingChoices({ kind, baseUrl, local })
        expect(choices.includes('list')).toBe(hasListPrices(kind, baseUrl))
        expect(choices.includes('free')).toBe(local)
        expect(choices).toEqual(expect.arrayContaining(['person', 'none']))
      }
})

test('a request made from any draft is one the contract takes, with a price source that was offered', () => {
  const urls = ['', ' ', 'http://127.0.0.1:9/v1', 'https://x.example.com', PRESETS[0]!.baseUrl]
  const draft = fc.record({
    name: fc.oneof(fc.string({ maxLength: 80, unit: 'grapheme' }), fc.constant('my-origin-origin')),
    baseUrl: fc.constantFrom(...urls),
    kind: fc.constantFrom(...ModelProviderKindSchema.options),
    local: fc.boolean(),
    pricing: fc.constantFrom(...ModelPricingSchema.options),
  })
  fc.assert(
    fc.property(draft, (value) => {
      const body = endpointRequest(value)
      if (!body) {
        expect(idFromName(value.name.trim()) === '' || value.baseUrl.trim() === '').toBe(true)
        return
      }
      const { label, ...rest } = CreateModelProviderRequestSchema.parse({
        ...body,
        label: body.label.slice(0, 80),
      })
      expect(label).toBe(value.name.trim().slice(0, 80))
      expect(pricingChoices(rest)).toContain(body.pricing)
    }),
    { numRuns: 300 },
  )
})

test('the readers are all named with their engine, and any change of them is another list', () => {
  for (const engine of EngineSchema.options)
    expect(readersLine([reader('builder', { engine })])).toMatch(/builder \([\w ]+\)/)
  expect(readersLine([])).toBe('No agent can read it.')
  const list = [reader('builder'), reader('reviewer', { engine: 'hermes' })]
  expect(readersLine(list)).toBe(
    'These agents run as your account and could read this key: builder (Codex), reviewer (Hermes).',
  )
  const mark = readersMark(list)
  expect(readersMark([...list].reverse())).toBe(mark)
  for (const other of [
    [],
    list.slice(1),
    [...list, reader('designer')],
    [list[0]!, reader('reviewer', { engine: 'codex' })],
    [list[0]!, reader('reviewer', { engine: 'hermes', name: 'other' })],
  ])
    expect(readersMark(other)).not.toBe(mark)
})

test('names, prices and held prices in words', () => {
  expect([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(joinNames)).toEqual([
    '',
    'a',
    'a and b',
    'a, b and c',
  ])
  const status = {
    source: '',
    fetchedAt: null,
    stale: false,
    held: 0,
    updateDaily: true,
    lastProblem: null,
  }
  const day = () => '3 December'
  expect(pricesLine(status, day)).toBe('No prices yet.')
  expect(pricesLine({ ...status, fetchedAt: 'x' }, day)).toBe('Prices from 3 December.')
  expect(pricesLine({ ...status, fetchedAt: 'x', stale: true }, day)).toMatch(/out of date\.$/)
  expect(heldLine(0)).toBeNull()
  expect(heldLine(1)).toMatch(/^1 price was/)
  expect(heldLine(4)).toMatch(/^4 prices were/)
})

test('a typed price is a number the server takes, nothing, or refused', () => {
  expect(['', ' ', '0', '1.25', '1,25', '100000'].map(typedUsd)).toEqual([
    null,
    null,
    0,
    1.25,
    1.25,
    100000,
  ])
  for (const text of ['-1', '1e3', '100000.1', 'free', '1.2.3', '$2', 'Infinity', 'NaN', '.5.'])
    expect(typedUsd(text), text).toBeUndefined()
})

test('S6-3: a typed context length is read as it was meant, or not at all', () => {
  expect([typedTokens(''), typedTokens('  ')]).toEqual([null, null])
  fc.assert(
    fc.property(fc.integer({ min: 1000, max: 100_000_000 }), (tokens) => {
      const grouped = tokens.toLocaleString('en-US')
      const ways = [String(tokens), ` ${tokens} `, grouped, grouped.replaceAll(',', ' ')]
      expect(ways.map(typedTokens)).toEqual(ways.map(() => tokens))
      if (tokens % 1000 === 0) expect(typedTokens(`${tokens / 1000}K`)).toBe(tokens)
    }),
  )
  fc.assert(
    fc.property(fc.string(), (text) => {
      const tokens = typedTokens(text)
      if (typeof tokens === 'number') {
        expect(tokens).toBeGreaterThanOrEqual(1000)
        expect(text.replace(/\D/g, '')).toBe(String(/k/i.test(text) ? tokens / 1000 : tokens))
      }
    }),
  )
  for (const wrong of ['0', '999', '1.5k', '1,5k', '12,34', '-2000', '1e6', '200000000', 'many'])
    expect([wrong, typedTokens(wrong)]).toEqual([wrong, undefined])
})
