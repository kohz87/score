import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { computeTrend } from '../../src/domain/reports-trend.ts'

const sqlite = {} as DatabaseSync

test('one unreadable agent makes every trend day unknown, never a partial sum (property)', () => {
  const now = Date.parse('2026-10-09T12:00:00Z')
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('builder', 'designer', 'reviewer', 'lead'), {
        minLength: 1,
        maxLength: 4,
      }),
      (agentIds) => {
        const unique = [...new Set(agentIds)]
        const costs = Object.fromEntries(unique.slice(1).map((id) => [id, []]))
        const trend = computeTrend({
          now,
          tz: 'UTC',
          runs: [],
          costs,
          agentIds: unique,
          sqlite,
        })
        expect(trend).toHaveLength(30)
        for (const day of trend) expect(day.spendUsd).toBeNull()
      },
    ),
    { numRuns: 20 },
  )
})

test('every known agent with no sessions is a known zero, not an unknown (property)', () => {
  const now = Date.parse('2026-10-09T12:00:00Z')
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('builder', 'designer', 'reviewer', 'lead'), {
        minLength: 1,
        maxLength: 4,
      }),
      (agentIds) => {
        const unique = [...new Set(agentIds)]
        const costs = Object.fromEntries(unique.map((id) => [id, []]))
        const trend = computeTrend({
          now,
          tz: 'UTC',
          runs: [],
          costs,
          agentIds: unique,
          sqlite,
        })
        for (const day of trend) expect(day.spendUsd).toBe(0)
      },
    ),
    { numRuns: 20 },
  )
})
