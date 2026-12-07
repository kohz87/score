import fc from 'fast-check'
import { expect, test } from 'vitest'
import { deriveSpeed, hasSpeed } from '../../src/domain/run-speed.ts'

// Fixed bugs (3.10.0 review, 0151921d): a bad stored speed reads as none, a figure never goes negative, and a span too
// short to mean anything gives no tokens/s.

const T0 = Date.parse('2026-10-27T10:00:00.000Z')
const iso = (ms: number) => new Date(T0 + ms).toISOString()

test('ttft is never negative and tokens/s needs a span of at least 500 ms', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: -5000, max: 60_000 }),
      fc.integer({ min: -5000, max: 60_000 }),
      fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
      (firstMs, endMs, tokens) => {
        const speed = deriveSpeed({
          startedAt: iso(0),
          firstOutputAt: iso(firstMs),
          endedAt: iso(endMs),
          outputTokens: tokens,
        })
        if (speed.ttftMs !== null) expect(speed.ttftMs).toBeGreaterThanOrEqual(0)
        if (firstMs < 0) expect(speed.ttftMs).toBeNull()
        if (endMs - firstMs < 500 || !tokens) expect(speed.tokensPerSecond).toBeNull()
        else expect(speed.tokensPerSecond).toBeCloseTo(tokens / ((endMs - firstMs) / 1000), 6)
      },
    ),
    { numRuns: 100 },
  )
})

test('unparseable stored times read as no figure, never NaN', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 12 }), (junk) => {
      fc.pre(Number.isNaN(Date.parse(junk)))
      const speed = deriveSpeed({
        startedAt: junk,
        firstOutputAt: junk,
        endedAt: junk,
        outputTokens: null,
      })
      expect(speed).toEqual({ ttftMs: null, tokensPerSecond: null, outputTokens: null })
      expect(hasSpeed(speed)).toBe(false)
    }),
    { numRuns: 50 },
  )
})
