import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import { exchangeCases } from './schemas-cases-exchanges.ts'

describe.each(exchangeCases)('%s', (name, valid, invalid) => {
  const schema = contract[name]
  test('round-trips a valid JSON fixture', () => {
    expect(schema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(schema.safeParse(invalid).success).toBe(false)
  })
})

test('a job change sets a turn limit or takes it off, and changes something (decision 197)', () => {
  const ok = (value: unknown) => contract.JobChangeRequestSchema.safeParse(value).success
  expect(ok({ jobTurnLimit: 20 })).toBe(true)
  expect(ok({ jobTurnLimit: null })).toBe(true)
  expect(ok({ jobTurnLimit: 0 })).toBe(false)
  expect(ok({})).toBe(false)
})
