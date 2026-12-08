import fc from 'fast-check'
import { expect, test } from 'vitest'
import { hold, heldTurn } from '../../src/domain/exchanges/budget.ts'
import { h, installExchangeBudgetsHarness, reviewUntilPaused } from './exchange-budgets-helpers.ts'

installExchangeBudgetsHarness()

// Fixed-bugs-5 (3.5.0, 86bdd2a2 and 8942a97d): while a person has not answered a hold, any later hold keeps the first
// held turn and its reason (a held turn is never lost); a later turn that can't go on is only recorded as dropped (each
// agent once, at most 8).

const NOW = '2026-10-24T10:00:00.000Z'
const REASONS = [
  'turn_failed',
  'no_decision',
  'author_stalled',
  'unreachable',
  'exchange_budget',
] as const

test('any run of later holds leaves the first held turn untouched and lists dropped agents once, at most 8', () => {
  const review = reviewUntilPaused()
  const first = heldTurn(h.db.sqlite, review.id)!
  const reason = h.exchanges()[0]!.pause!.reason
  const { resume: _resume, dropped: _dropped, ...turn } = first
  void _resume
  void _dropped
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          reason: fc.constantFrom(...REASONS),
          agent: fc.option(
            fc.constantFrom('a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10'),
            { nil: null },
          ),
        }),
        { minLength: 1, maxLength: 25 },
      ),
      (holds) => {
        for (const next of holds)
          hold(
            h.db.sqlite,
            review.id,
            next.reason,
            next.agent ? { ...turn, agentId: next.agent, input: `for ${next.agent}` } : null,
            NOW,
            'later',
          )
        const now = heldTurn(h.db.sqlite, review.id)!
        const { dropped, ...rest } = now
        const { dropped: _was, ...firstRest } = first
        void _was
        expect(rest).toEqual(firstRest)
        expect(new Set(dropped ?? []).size).toBe((dropped ?? []).length)
        expect((dropped ?? []).length).toBeLessThanOrEqual(8)
        expect(h.exchanges()[0]!.pause!.reason).toBe(reason)
      },
    ),
    { numRuns: 50 },
  )
})
