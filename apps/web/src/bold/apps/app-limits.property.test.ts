import { AppLimitsSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { moneyText, readMoney, readTokens, tokensText, todaysUse } from './app-limits.ts'

const limits = fc.record({
  tokensPerDay: fc.integer({ min: 1, max: 100_000_000 }),
  moneyPerDay: fc.option(
    fc.double({ min: 1e-9, max: 10_000, noNaN: true }).filter((n) => n > 0),
    { nil: null },
  ),
})

test('a limit that is shown is read as the same limit', () => {
  fc.assert(
    fc.property(limits, (one) => {
      expect(readTokens(tokensText(one))).toEqual({ value: one.tokensPerDay })
      const money = readMoney(moneyText(one))
      expect('value' in money).toBe(true)
      if ('value' in money && money.value !== null && one.moneyPerDay !== null)
        expect(Math.abs(money.value - one.moneyPerDay)).toBeLessThanOrEqual(one.moneyPerDay * 1e-9)
      else expect(money).toEqual({ value: one.moneyPerDay })
    }),
    { numRuns: 300 },
  )
})

test('whatever is typed is a limit the contract takes, or a sentence', () => {
  const typed = fc.oneof(
    fc.string(),
    fc.string({ unit: fc.constantFrom(...'0123456789.,$ -+e') }),
    fc.double().map(String),
  )
  fc.assert(
    fc.property(typed, typed, (tokens, money) => {
      const [t, m] = [readTokens(tokens), readMoney(money)]
      if ('problem' in t) expect(t.problem).toMatch(/\.$/)
      if ('problem' in m) expect(m.problem).toMatch(/\.$/)
      const read = {
        tokensPerDay: 'value' in t ? t.value : 1,
        moneyPerDay: 'value' in m ? m.value : null,
      }
      expect(AppLimitsSchema.safeParse(read).success).toBe(true)
    }),
    { numRuns: 500 },
  )
})

test('a text that could be read in two ways, or is no number, is refused', () => {
  for (const text of ['', 'many', '1.000', '1,00', '-5', '0', '1e5', '100k', '100,000,001'])
    expect(readTokens(text), text).toHaveProperty('problem')
  for (const text of ['free', '0', '-1', '2,50', '1,000', '1e3', '10001', 'NaN'])
    expect(readMoney(text), text).toHaveProperty('problem')
  expect(readTokens(' 250 000 ')).toEqual({ value: 250_000 })
  expect(readMoney('$2.50')).toEqual({ value: 2.5 })
  expect(readMoney(' ')).toEqual({ value: null })
})

test('the use of today never says 0 for a cost that isn’t known, and says when a limit is gone', () => {
  const today = { tokens: 1200, cost: null, calls: 3, unknown: 1 }
  const of = (use: object, moneyPerDay: number | null = null) =>
    todaysUse({ today: { ...today, ...use }, limits: { tokensPerDay: 2000, moneyPerDay } })
  expect(of({})).toEqual({
    level: 'near',
    words:
      'Today: 3 questions, 1,200 of 2,000 tokens, cost not known. For 1 of them the use isn’t known. They count as much as they could have used. 60% of the limit for today is used.',
  })
  expect(of({ tokens: 100, cost: 0.001 }).words).toContain('less than $0.01')
  expect(of({ tokens: 100, cost: 0.001 }).level).toBe('fine')
  expect(of({ tokens: 2000 }).level).toBe('over')
  expect(of({ tokens: 100, cost: 2 }, 2)).toMatchObject({ level: 'over' })
  expect(of({ calls: 0, tokens: 0 }).words).toBe('It hasn’t asked a model today.')
})
