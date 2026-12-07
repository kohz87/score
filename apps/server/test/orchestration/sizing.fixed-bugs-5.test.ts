// EG.5: 71a1c3ae (combined review, 2026-10-27) coding reserves are sized by the effective size: the lead's steps plus
// the helpers' and the advisor's, not the lead's alone.
import fc from 'fast-check'
import { HELPER_STEPS_UNLIMITED_SIZING } from '@score/contract'
import { expect, test } from 'vitest'
import { ADVISOR_STEPS } from '../../src/domain/orchestration/advisor.ts'
import { effectiveSize } from '../../src/domain/orchestration/helpers-config.ts'
import type { OrchRow } from '../../src/domain/orchestration/store.ts'

const row = (parts: Partial<OrchRow>) => parts as OrchRow

test('the effective size adds the helpers and the advisor to the lead, and never goes below the lead', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 40 }),
      fc.integer({ min: 1, max: 6 }),
      fc.option(
        fc.record({
          maxSteps: fc.option(fc.integer({ min: 1, max: 80 }), { nil: null }),
          maxConcurrent: fc.integer({ min: 1, max: 6 }),
        }),
        { nil: null },
      ),
      fc.boolean(),
      (maxSteps, maxConcurrent, helpers, advisor) => {
        const size = effectiveSize(
          row({
            max_steps: maxSteps,
            max_concurrent_steps: maxConcurrent,
            advisor_agent_id: advisor ? 'reviewer' : null,
            helpers_json: helpers
              ? JSON.stringify({
                  agentIds: ['designer'],
                  scan: false,
                  scanFolder: null,
                  splitTo: 'lead',
                  ...helpers,
                })
              : null,
          }),
        )
        const helperSteps = helpers ? (helpers.maxSteps ?? HELPER_STEPS_UNLIMITED_SIZING) : 0
        expect(size.steps).toBe(maxSteps + helperSteps + (advisor ? ADVISOR_STEPS : 0))
        expect(size.concurrent).toBe(maxConcurrent + (helpers?.maxConcurrent ?? 0))
        expect(size.steps).toBeGreaterThanOrEqual(maxSteps)
      },
    ),
    { numRuns: 100 },
  )
})
