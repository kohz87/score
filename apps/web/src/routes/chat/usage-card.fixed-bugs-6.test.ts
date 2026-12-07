import type { CodingQuota, CodingQuotaWindow } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { buildUsageCard } from './usage-card.ts'

// Fixed bug (99be9b80): the /usage card drew a bar and a share for a window that had reset since it was read.

const NOW = Date.UTC(2026, 10, 12, 12, 0, 0)
const context = { model: 'm', tokens: null, costUsd: null, contextLength: 100_000 }
const windowOf = fc.record({
  name: fc.constantFrom('5 hours' as const, 'week' as const),
  group: fc.constant(null),
  usedPercent: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
  resetsAt: fc
    .integer({ min: NOW - 20 * 86_400_000, max: NOW + 20 * 86_400_000 })
    .map((ms) => new Date(ms).toISOString()),
}) as fc.Arbitrary<CodingQuotaWindow>

test('a window that has reset has no share and no bar on the card, and says why', () => {
  fc.assert(
    fc.property(fc.array(windowOf, { minLength: 1, maxLength: 4 }), (windows) => {
      const quota: CodingQuota = {
        runtime: 'claude-code',
        seenAt: new Date(NOW - 86_400_000).toISOString(),
        windows,
        source: 'turn',
      }
      const card = buildUsageCard(
        undefined,
        'Builder',
        context,
        quota,
        'claude-code',
        new Date(NOW),
      )
      if (card.quota.kind !== 'windows') throw new Error('expected windows')
      card.quota.windows.forEach((shown, i) => {
        if (Date.parse(windows[i]!.resetsAt!) <= NOW) {
          expect(shown.left).toBeNull()
          expect(shown.exact).toBeNull()
          expect(shown.resets).toBeNull()
          expect(shown.missing).toBe('reset since it was read')
        }
      })
    }),
    { numRuns: 60 },
  )
})
