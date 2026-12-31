import { expect, test } from 'vitest'
import {
  codingUsageSummary,
  localCommandMenu,
  meterText,
  parseLocalCommand,
  usageSummary,
} from './context-meter.ts'
import { codingQuota, NOW, WEEK_DAY } from '../../bold/quota/quota-test-data.ts'

const full = {
  model: 'm',
  tokens: { input: 90_000, output: 10_000 },
  costUsd: 0.5,
  contextLength: 200_000,
}

test('the meter shows tokens, window and cost, and hides when usage is unknown', () => {
  expect(meterText(full)).toBe('100k of 200k tokens · $0.5000')
  expect(meterText({ ...full, tokens: null })).toBeNull()
  expect(meterText({ ...full, contextLength: null, costUsd: null })).toBe('100k tokens')
})

test('/usage summarises tokens, cost and model', () => {
  expect(usageSummary('Builder', full)).toContain('Input 90,000')
  expect(usageSummary('Builder', { ...full, tokens: null })).toBe(
    'Builder hasn’t reported any usage yet.',
  )
})

test('local commands are only the bare forms; /model with a message goes to the server', () => {
  expect(parseLocalCommand('/compress')).toEqual({ kind: 'compress', words: '' })
  expect(parseLocalCommand(' /usage ')).toEqual({ kind: 'usage' })
  expect(parseLocalCommand('/status')).toBeNull()
  expect(parseLocalCommand('/status', true)).toEqual({ kind: 'usage' })
  expect(parseLocalCommand('/model gpt-6')).toEqual({ kind: 'model', model: 'gpt-6' })
  expect(parseLocalCommand('/model gpt-6 hello there')).toBeNull()
  expect(parseLocalCommand('/compressed')).toBeNull()
  // Words for the summary: a coding program's only; another engine's goes to the server as before.
  expect(parseLocalCommand('/compress the colours', true)).toEqual({
    kind: 'compress',
    words: 'the colours',
  })
  expect(parseLocalCommand('/compress the colours')).toBeNull()
  expect(parseLocalCommand('/assign @lead x')).toBeNull()
})

test('/usage for a coding agent adds the plan windows and when they were read', () => {
  const plan = { ...full, costUsd: null }
  const text = codingUsageSummary('Builder', plan, codingQuota(), 'claude-code', NOW)
  expect(text).toContain('Builder: 100k of 200k tokens')
  expect(text).not.toContain('$')
  expect(text).toContain('Plan usage, so no dollar cost')
  expect(text).toContain('CLAUDE PLAN QUOTA')
  expect(text).toContain('5 hours 62% left · resets 5:40 am')
  expect(text).toContain(`Week 80% left · resets ${WEEK_DAY}, 5:40 am`)
  expect(text).toContain('Read after the 5:05 am turn.')
})

test('/usage of a coding agent that doesn’t say the size of its context says so, and keeps the cost of the session', () => {
  const text = codingUsageSummary('Builder', { ...full, tokens: null }, null, 'claude-code', NOW)
  expect(text).toContain('Builder doesn’t say how full its context is. This session: $0.5000.')
  expect(text).not.toContain('100k')
})

test('/usage keeps a reported dollar cost and says when the plan reading is missing', () => {
  expect(codingUsageSummary('Builder', full, undefined, 'codex', NOW)).toContain('$0.5000')
  expect(codingUsageSummary('Builder', full, undefined, 'codex', NOW)).toContain(
    'Quota couldn’t be read.',
  )
  expect(codingUsageSummary('Builder', full, null, 'codex', NOW)).toContain(
    'Quota · shows after its first turn.',
  )
})

test('the slash menu offers /status only for a coding agent, with the quota description', () => {
  expect(localCommandMenu(false).map((item) => item.name)).toEqual(['compress', 'usage'])
  expect(localCommandMenu(true).map((item) => item.name)).toEqual(['compress', 'usage', 'status'])
  expect(localCommandMenu(false).find((item) => item.name === 'usage')?.description).toBe(
    'Show tokens and cost for this agent.',
  )
  expect(localCommandMenu(true)[0]?.description).toBe(
    'Compact this agent’s session. Add words for what it must keep.',
  )
  expect(localCommandMenu(false)[0]?.description).toBe('Compact this agent’s session.')
  expect(localCommandMenu(true).find((item) => item.name === 'usage')?.description).toBe(
    'Show tokens, context and plan quota',
  )
  expect(localCommandMenu(true).find((item) => item.name === 'status')?.description).toBe(
    'Show tokens, context and plan quota',
  )
})

test('S6-3: a context length nobody said is “not known”, never a dash or a number', () => {
  const unknown = { ...full, contextLength: null }
  expect(usageSummary('Builder', unknown)).toContain('Context length: not known')
  expect(usageSummary('Builder', full)).not.toContain('not known')
  expect(usageSummary('Builder', { ...unknown, tokens: null })).not.toContain('not known')
})
