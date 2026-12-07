import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { profileSpendInWindow } from '../../src/domain/spend.ts'

const sqlite = {} as DatabaseSync

test('sessions that start after the window never make its spend unknown (property)', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          sessionId: fc.uuid(),
          startedAt: fc.integer({ min: 2_000, max: 20_000 }),
          costUsd: fc.oneof(fc.constant(null), fc.double({ min: 0, max: 100, noNaN: true })),
          estimated: fc.boolean(),
        }),
        { minLength: 1, maxLength: 20 },
      ),
      (sessions) => {
        const to = 1_000
        expect(
          profileSpendInWindow(
            sqlite,
            'builder',
            sessions.map((session) => ({ ...session, startedAt: to + session.startedAt })),
            0,
            to,
          ),
        ).toBe(0)
      },
    ),
    { numRuns: 30 },
  )
})

test('a session inside the window with no cost still makes spend unknown', () => {
  expect(
    profileSpendInWindow(
      sqlite,
      'builder',
      [{ sessionId: 's1', startedAt: 500, costUsd: null, estimated: false }],
      0,
      1_000,
    ),
  ).toBeNull()
})
