import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import * as contract from '../src/index.ts'
import { scoreAgentCases } from './schemas-cases-score-agents.ts'

describe.each(scoreAgentCases)('%s', (name, valid, invalid) => {
  const schema = contract[name]
  test('round-trips a valid JSON fixture', () => {
    expect(schema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(schema.safeParse(invalid).success).toBe(false)
  })
})

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success
const valid = (name: (typeof scoreAgentCases)[number][0]) =>
  scoreAgentCases.find(([found]) => found === name)![1] as Record<string, unknown>

test('a provider id is a plain word that can never be read as another key’s address', () => {
  for (const id of ['a', '9', 'open-router', 'origin', 'origin-a', 'a'.repeat(32)])
    expect(ok(contract.ModelProviderIdSchema, id), id).toBe(true)
  for (const id of ['', 'A', 'a_b', '-a', 'a-', 'a--b', 'a-origin', 'a-b-origin', 'a'.repeat(33)])
    expect(ok(contract.ModelProviderIdSchema, id), id).toBe(false)
})

test('a key has 16 to 512 characters', () => {
  const body = valid('PutModelKeyRequestSchema')
  for (const [length, accepted] of [
    [15, false],
    [16, true],
    [512, true],
    [513, false],
  ] as const)
    expect(ok(contract.PutModelKeyRequestSchema, { ...body, key: 'k'.repeat(length) })).toBe(
      accepted,
    )
})

const REQUESTS = scoreAgentCases
  .map(([name]) => name)
  .filter((name) => /Request|Create|PutPrice|ModelChoice/.test(name))

test.each(REQUESTS)('%s refuses a field it doesn’t know', (name) => {
  expect(ok(contract[name], valid(name))).toBe(true)
  expect(ok(contract[name], { ...valid(name), extra: 1 })).toBe(false)
})

test('no answer has a place for a password or a whole key', () => {
  const answers = scoreAgentCases.map(([name]) => name).filter((name) => !REQUESTS.includes(name))
  expect(answers).toContain('ModelProvidersResponseSchema')
  for (const name of answers) {
    const text = JSON.stringify(z.toJSONSchema(contract[name], { unrepresentable: 'any' }))
    expect(text, name).not.toContain('"password"')
    // The only `key` is the object with its source and last four characters.
    for (const [, shape] of text.matchAll(/"key":(\{.{0,40})/g))
      expect(shape, name).toContain('{"anyOf":[{"type":"object"')
  }
})

test('a model name is one line of whole characters', () => {
  for (const name of ['m', 'org/Model-1.5:free', 'modèle 😀'])
    expect(ok(contract.ModelNameSchema, name), name).toBe(true)
  for (const name of [
    '',
    'a\0b',
    'a\nb',
    'a\r',
    'a\u0085b',
    'a\u2028b',
    'a\u2029b',
    'a\ud83d',
    '\ude00a',
  ])
    expect(ok(contract.ModelNameSchema, name), JSON.stringify(name)).toBe(false)
})

test('a patch changes at least one thing; a password or an undefined field is none', () => {
  const provider = contract.PatchModelProviderRequestSchema
  expect(ok(provider, {})).toBe(false)
  expect(ok(provider, { label: undefined, password: 'example' })).toBe(false)
  expect(ok(provider, { baseUrl: 'https://models.example', password: 'example' })).toBe(true)
  expect(ok(provider, { local: false })).toBe(true)
  const profile = contract.PatchAgentProfileRequestSchema
  expect(ok(profile, { name: undefined })).toBe(false)
  expect(ok(profile, { fallbacks: [] })).toBe(true)
  // Read-only until agents have tools (RT.R3).
  for (const field of [{ sandbox: 'local' }, { network: true }, { workspace: '/tmp' }])
    expect(ok(profile, { name: 'Builder', ...field })).toBe(false)
  const four = Array.from({ length: 4 }, () => valid('ModelChoiceSchema'))
  expect(ok(profile, { fallbacks: four })).toBe(false)
})

test('a profile text is limited in bytes, not characters', () => {
  const put = (text: string) => ok(contract.PutProfileTextRequestSchema, { text, baseRevision: 0 })
  const max = contract.PROFILE_TEXT_MAX_BYTES
  expect([max, contract.PROFILE_TEXT_WARN_BYTES]).toEqual([262_144, 32_768])
  expect(put('a'.repeat(max))).toBe(true)
  expect(put('a'.repeat(max + 1))).toBe(false)
  // Three bytes each: 87,381 of them and one more byte are exactly the limit.
  expect(put('€'.repeat(87_381) + 'a')).toBe(true)
  expect(put('€'.repeat(87_382))).toBe(false)
})

test('the prices a person entered are read back as they were sent', () => {
  const sent = valid('PersonPriceRequestSchema')
  const second = { ...sent, model: 'example/small', cacheReadUsd: 0.5 }
  const answer = { items: [sent, second] }
  expect(contract.PersonPricesResponseSchema.parse(answer)).toEqual(answer)
  expect(ok(contract.PersonPricesResponseSchema, { items: [{ ...sent, provider: 'x' }] })).toBe(
    false,
  )
})

test('every cost source can be accepted at once, wherever unknown cost is accepted', () => {
  const all = contract.CostSourceSchema.options
  expect(all).toContain('score')
  const refused = (schema: z.ZodType, body: unknown) =>
    (schema.safeParse(body).error?.issues ?? []).filter((issue) =>
      issue.path.includes('acceptUnknownCost'),
    )
  for (const schema of [contract.OrchestrationCreateSchema, contract.WorkflowRunCreateSchema]) {
    expect(refused(schema, { acceptUnknownCost: all })).toEqual([])
    expect(refused(schema, { acceptUnknownCost: [...all, 'score'] })).toHaveLength(1)
  }
  for (const side of ['add', 'remove']) {
    const body = (list: string[]) => ({ acceptUnknownCost: { [side]: list } })
    expect(refused(contract.LimitsDecisionSchema, body([...all]))).toEqual([])
    expect(refused(contract.LimitsDecisionSchema, body([...all, 'score']))).toHaveLength(1)
  }
})
