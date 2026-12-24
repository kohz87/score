import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { TokenCount } from '../../src/domain/coding-count.ts'
import { shareOf, type RunShare, type SessionTotals } from '../../src/domain/coding-session.ts'
import '../helpers/fast-check-seed.ts'

// RT.U1-36: the share of one run, told from what the program says of its whole session.

const MODELS = ['large', 'small', 'tiny']
const amount = fc.integer({ min: 2, max: 9999 })
const usage = fc.record({
  model: fc.constantFrom(...MODELS),
  ...{ fresh: amount, cached: amount, written: amount, output: amount, nanos: amount },
})
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('turn' as const), usage }) },
  // Stopped, and the program said nothing.
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('silent' as const), usage }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('restart' as const) }) },
)
type Used = { fresh: number; cached: number; written: number; output: number }
const NOTHING: Used = { fresh: 0, cached: 0, written: 0, output: 0 }

/** A program that counts over its session, as Claude Code does. */
function program() {
  let nanos = 0
  const models = new Map<string, Used>()
  return {
    restart() {
      nanos = 0
      models.clear()
    },
    use(one: Used & { model: string; nanos: number }) {
      nanos += one.nanos
      const was = models.get(one.model) ?? NOTHING
      models.set(one.model, {
        ...{ fresh: was.fresh + one.fresh, cached: was.cached + one.cached },
        ...{ written: was.written + one.written, output: was.output + one.output },
      })
    },
    says: () => ({
      costUsd: nanos / 1e9,
      ofSession: true,
      counts: [...models].map(([model, { fresh, cached, written, output }]): TokenCount => ({
        ...{ model, input: fresh + cached + written, cached, cacheWrite: written, output },
      })),
    }),
  }
}
const FIELDS = ['input', 'cached', 'cacheWrite', 'output'] as const
const sums = (shares: RunShare[]) => {
  const total: Record<string, number> = { nanos: 0 }
  for (const { costUsd, counts } of shares) {
    total['nanos']! += Math.round((costUsd ?? 0) * 1e9)
    for (const count of counts)
      for (const field of FIELDS) {
        const key = `${count.model} ${field}`
        total[key] = (total[key] ?? 0) + count[field]!
      }
  }
  return total
}

test('U36-f: whatever the order of turns, stops, restarts and models, the shares of a session add up to its last total', () => {
  fc.assert(
    fc.property(fc.array(step, { maxLength: 14 }), (steps) => {
      const session = program()
      let known: SessionTotals | null = null
      let shares: RunShare[] = []
      let used = false
      const say = () => {
        const { share, totals } = shareOf(session.says(), known)
        known = totals
        shares.push(share)
        expect(share.costUsd).toBeGreaterThanOrEqual(0)
        for (const count of share.counts)
          for (const field of FIELDS) expect(count[field]).toBeGreaterThanOrEqual(0)
        expect(sums(shares)).toEqual(sums([{ ...session.says() }]))
      }
      for (const each of steps) {
        // Without a turn in between, the one after a restart says what the one before said: nothing can tell.
        if (each.kind === 'restart') {
          if (!used) continue
          used = false
          session.restart()
          // The first turn after it is smaller than all before: that is how a restart shows.
          session.use({ model: 'large', fresh: 1, cached: 0, written: 0, output: 1, nanos: 1 })
          shares = []
          say()
        } else {
          session.use(each.usage)
          used ||= each.kind === 'turn'
          if (each.kind === 'turn') say()
        }
      }
    }),
  )
})

const count = (model: string | null, input: number, output: number): TokenCount => ({
  ...{ model, input, output, cached: null, cacheWrite: null },
})

test('a turn that names no model goes on from the session’s one total, whichever model it ran on', () => {
  const one = shareOf({ costUsd: null, ofSession: true, counts: [count(null, 100, 10)] }, null, 'a')
  const two = { costUsd: null, ofSession: true, counts: [count(null, 150, 12)] }
  expect(shareOf(two, one.totals, 'b').share.counts).toEqual([count(null, 50, 2)])
})

test('a turn with a cost and no counts leaves the tokens to the next one; a count of the turn alone goes on top', () => {
  const first = shareOf({ costUsd: 1, ofSession: true, counts: [count('a', 100, 10)] }, null, 'a')
  const costOnly = shareOf({ costUsd: 1.5 }, first.totals, 'a')
  expect(costOnly.share).toEqual({ costUsd: 0.5, counts: [] })
  const own = shareOf({ costUsd: 1.75, counts: [count(null, 40, 4)] }, costOnly.totals, 'a')
  expect(own.share).toEqual({ costUsd: 0.25, counts: [count(null, 40, 4)] })
  const last = { costUsd: 2, ofSession: true, counts: [count('a', 160, 16)] }
  expect(shareOf(last, own.totals, 'a').share).toEqual({
    ...{ costUsd: 0.25, counts: [count('a', 20, 2)] },
  })
})

test('a model that is gone: the tokens began again, and the cost goes on unless it is smaller', () => {
  const before = { costUsd: 1, models: { a: { input: 9, cached: 0, cacheWrite: 0, output: 9 } } }
  const said = { ofSession: true, counts: [count('b', 50, 5)] }
  expect(shareOf({ ...said, costUsd: 1.5 }, before).share).toEqual({
    ...{ costUsd: 0.5, counts: [count('b', 50, 5)] },
  })
  expect(shareOf({ ...said, costUsd: 0.5 }, before).share.costUsd).toBe(0.5)
})
