import { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { readSessionTreeCost } from '../../../src/hermes/live/run-cost.ts'

// Fixed bugs (26eb0bee, 9373c7c3): status "unknown" with 0.0 is not free; a reply whose usage is missing (calls counted,
// tokens not) is not free either. Spend that can't be read is unknown for the whole tree, never zero.

let state: DatabaseSync
beforeEach(() => {
  state = new DatabaseSync(':memory:')
  state.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT, started_at REAL, cost_status TEXT,
    estimated_cost_usd REAL, actual_cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER, api_call_count INTEGER)`)
})
afterEach(() => state.close())

type Kind = 'estimated' | 'unknown-used' | 'unknown-calls-only' | 'untouched' | 'included'
const kind = fc.constantFrom<Kind>(
  'estimated',
  'unknown-used',
  'unknown-calls-only',
  'untouched',
  'included',
)
const cents = fc.integer({ min: 0, max: 500 })

function insert(id: string, parent: string | null, k: Kind, value: number, order: number) {
  const status = k === 'estimated' ? 'estimated' : k === 'included' ? 'included' : 'unknown'
  const tokens = k === 'unknown-used' || k === 'estimated' ? 10 : 0
  const calls = k === 'untouched' || k === 'included' ? 0 : 1
  state
    .prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, NULL, ?, 0, ?)')
    .run(id, parent, 2000 + order, status, k === 'estimated' ? value / 100 : 0, tokens, calls)
}

test('a tree costs the sum of its priced rows, is free only when every row is, and is unknown when any row is', () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(kind, cents), { minLength: 1, maxLength: 7 }), (rows) => {
      state.exec('DELETE FROM sessions')
      rows.forEach(([k, value], index) =>
        insert(`s${index}`, index === 0 ? null : 's0', k, value, index),
      )
      const cost = readSessionTreeCost(state, 's0')!
      const unreadable = rows.some(([k]) => k === 'unknown-used' || k === 'unknown-calls-only')
      if (unreadable) {
        expect(cost.usd).toBeNull()
      } else {
        const sum = rows.reduce(
          (total, [k, value]) => total + (k === 'estimated' ? value / 100 : 0),
          0,
        )
        expect(cost.usd).toBeCloseTo(sum, 9)
      }
    }),
    { numRuns: 80 },
  )
})
