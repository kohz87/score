import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import { agentTabCases } from './schemas-cases-agent-tabs.ts'

describe.each(agentTabCases)('%s', (name, valid, invalid) => {
  test('round-trips a valid JSON fixture', () => {
    expect(contract[name].parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(contract[name].safeParse(invalid).success).toBe(false)
  })
})

test('a skill is saved with 1 to 64 files of at most 256 KB, and nothing else in the request', () => {
  const takes = (request: unknown) => contract.PutTeamSkillRequestSchema.safeParse(request).success
  const files = (count: number) =>
    Array.from({ length: count }, (_, n) => ({ path: `f${n}.md`, text: '' }))
  expect(takes({ files: files(64) })).toBe(true)
  expect(takes({ files: files(65) })).toBe(false)
  expect(takes({ files: [{ path: 'a', text: 'x'.repeat(262_144) }] })).toBe(true)
  expect(takes({ files: [{ path: 'a', text: 'x'.repeat(262_145) }] })).toBe(false)
  for (const path of ['', 'x'.repeat(201), 'a\0b'])
    expect(takes({ files: [{ path, text: '' }] })).toBe(false)
  expect(takes({ files: files(1), agents: ['builder'] })).toBe(false)
  expect(takes({ files: files(1), baseDigest: 'A'.repeat(64) })).toBe(false)
})
