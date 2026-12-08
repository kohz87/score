import type { CodingQuota, CodingQuotaWindow } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { freshQuota, leftPercent, missingText, quotaUsageLines } from './quota-view.ts'

// Fixed bug (99be9b80): a quota window that reset since it was read showed its old share ("7% left this week").

const NOW = Date.UTC(2026, 10, 12, 12, 0, 0)
const windowOf = fc.record({
  name: fc.constantFrom('5 hours' as const, 'week' as const),
  group: fc.constant(null),
  usedPercent: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
  resetsAt: fc.option(
    fc
      .integer({ min: NOW - 30 * 86_400_000, max: NOW + 30 * 86_400_000 })
      .map((ms) => new Date(ms).toISOString()),
    { nil: null },
  ),
}) as fc.Arbitrary<CodingQuotaWindow>

const quotaOf = (windows: CodingQuotaWindow[]): CodingQuota => ({
  runtime: 'claude-code',
  seenAt: new Date(NOW - 86_400_000).toISOString(),
  windows,
  source: 'turn',
})

test('a window whose reset time has passed never reports a share; one still ahead is untouched', () => {
  fc.assert(
    fc.property(fc.array(windowOf, { maxLength: 6 }), (windows) => {
      const now = new Date(NOW)
      const fresh = freshQuota(quotaOf(windows), now)
      expect(fresh.windows).toHaveLength(windows.length)
      fresh.windows.forEach((window, i) => {
        const was = windows[i]!
        const passed = was.resetsAt !== null && Date.parse(was.resetsAt) <= NOW
        if (passed) {
          expect(leftPercent(window)).toBeNull()
          expect(window.resetsAt).toBeNull()
          expect(missingText(window)).toBe('reset since it was read')
        } else {
          expect(window).toEqual(was)
        }
      })
    }),
    { numRuns: 80 },
  )
})

test('the /usage lines never print a share for a window that has reset', () => {
  fc.assert(
    fc.property(fc.array(windowOf, { minLength: 1, maxLength: 6 }), (windows) => {
      const lines = quotaUsageLines(quotaOf(windows), new Date(NOW))
      windows.forEach((window, i) => {
        if (window.resetsAt !== null && Date.parse(window.resetsAt) <= NOW)
          expect(lines[i]).toContain('reset since it was read')
      })
    }),
    { numRuns: 60 },
  )
})
