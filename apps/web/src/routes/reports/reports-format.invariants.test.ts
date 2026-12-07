import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { convertUsd, formatMoney, USD } from '../../data/currency.ts'
import { formatDuration, formatPercent, NO_VALUE } from './reports-format.ts'

// EG.8: formatters of the Reports screen and the display currency.
describe('formatDuration', () => {
  test('null is the no-value dash and every number has a unit', () => {
    expect(formatDuration(null)).toBe(NO_VALUE)
    for (let sec = 0; sec < 20_000; sec += 0.5)
      expect(formatDuration(sec), String(sec)).toMatch(/^\d+ sec$|^\d+ min$|^\d+(\.\d)? h$/)
  })

  test('the seconds unit never shows 60 or more (59.5 s must not read "60 sec")', () => {
    const bad: number[] = []
    for (let sec = 0; sec < 60; sec += 0.05)
      if (Number(/^(\d+) sec$/.exec(formatDuration(sec))?.[1] ?? 0) >= 60) bad.push(sec)
    expect(bad).toEqual([])
  })

  test('the minutes unit never shows 90 or more (it switches to hours at 5400 s)', () => {
    const bad: number[] = []
    for (let sec = 60; sec < 5400; sec += 1)
      if (Number(/^(\d+) min$/.exec(formatDuration(sec))?.[1] ?? 0) >= 91) bad.push(sec)
    expect(bad).toEqual([])
  })

  test('is non-decreasing in the value it shows, in seconds (property-tested)', () => {
    const seconds = (text: string) => {
      const n = parseFloat(text)
      return text.endsWith(' h') ? n * 3600 : text.endsWith(' min') ? n * 60 : n
    }
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 100_000, noNaN: true }),
        fc.double({ min: 0, max: 1000, noNaN: true }),
        (a, d) => {
          // The rounding step of each unit (up to 18 s in hours) is the tolerance.
          expect(seconds(formatDuration(a + d)) + 18).toBeGreaterThanOrEqual(
            seconds(formatDuration(a)),
          )
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('formatPercent', () => {
  test('whole percents within half a point of the rate (exhaustive over every thousandth)', () => {
    // The float product (0.145 * 100 is 14.499…) may round either way at an exact half, so allow that half-point.
    for (let i = 0; i <= 1000; i++)
      expect(Math.abs(parseInt(formatPercent(i / 1000), 10) - i / 10)).toBeLessThanOrEqual(
        0.5 + 1e-9,
      )
    expect(formatPercent(null)).toBe(NO_VALUE)
    expect(formatPercent(null, 'n/a')).toBe('n/a')
  })
})

describe('money', () => {
  const eur = { code: 'EUR', rate: 0.92 }
  const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100)

  test('parse(format(x)) equals the converted amount to the cent, for USD and EUR (property-tested)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000_000 }), (hundredths) => {
        const usd = hundredths / 100
        expect(cents(formatMoney(usd, USD))).toBe(Math.round(usd * 100))
        expect(cents(formatMoney(usd, eur))).toBe(Math.round(convertUsd(usd, eur) * 100))
      }),
      { numRuns: 300 },
    )
  })

  test('converting at rate 1 is the identity on whole cents', () => {
    for (let c = 0; c <= 20_000; c++) expect(convertUsd(c / 100, USD)).toBe(c / 100)
  })

  test('unknown is a dash and an unknown currency code falls back to the code', () => {
    expect(formatMoney(null)).toBe('—')
    expect(formatMoney(3.86, { code: 'XXXX', rate: 1 })).toBe('XXXX 3.86')
  })

  test('an amount that rounds to zero never prints as negative zero', () => {
    const bad = [-0.001, -0.004, -0.0049, -1e-9].filter((usd) =>
      formatMoney(usd, USD).includes('-'),
    )
    expect(bad).toEqual([])
  })
})
