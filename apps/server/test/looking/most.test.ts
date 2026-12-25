import { expect, test } from 'vitest'
import { usedToday } from '../../src/domain/looking/spend.ts'
import { MOST_OUTPUT } from '../../src/runtimes/score/looking/run.ts'
import type { PriceCall } from '../../src/runtimes/score/types.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { step } from '../score/tools-loop-helpers.ts'
import { allRows, connector, lookingWorld, PRICE, suggest } from './world.ts'

// U5-1ar: what a call is counted at is really the most it can cost: with its tools, with as much answer as it may give, and at
// that when its cost never came.

engineSuite()
withMemory()

const kept = (w: Parameters<typeof allRows>[0]) =>
  Number(allRows(w, 'SELECT most_usd FROM model_calls ORDER BY started_at DESC LIMIT 1')[0]!['most_usd']) // prettier-ignore

test('U5-1ar: a good call whose cost isn’t known counts at the most it could cost', async () => {
  const w = await lookingWorld()
  let known = true
  w.model.price = ((call) => (known ? PRICE(call) : { kind: 'unknown' })) as PriceCall
  w.model.scripts = () => {
    known = false
    return step(suggest())
  }
  w.set({ look: { usdPerDay: 1 } })
  await w.look()
  const [row] = allRows(w, 'SELECT outcome, cost_usd, most_usd FROM model_calls')
  expect(row).toMatchObject({ outcome: 'ok', cost_usd: null })
  expect(row!['most_usd']).toBeGreaterThan(0.05)
  expect(usedToday(w.sqlite, 'UTC', w.now())).toBeCloseTo(Number(row!['most_usd']), 9)
})

test('U5-1ar: the tools that go along count as what is sent', async () => {
  const w = await lookingWorld()
  w.model.scripts = () => step(suggest())
  const about = 'x'.repeat(3900)
  connector(w, 'desk', Array.from({ length: 10 }, (_, n) => ({ name: `get_ticket_${n}`, hint: 1 as const, description: about }))) // prettier-ignore
  w.set({ look: { usdPerDay: 1, sources: ['lists'] } })
  await w.look()
  const without = kept(w)
  w.time += 1000
  w.set({ look: { usdPerDay: 1, sources: ['lists', 'mcp:desk'] } })
  const [asked] = await w.look()
  const bytes = JSON.stringify(asked!.tools).length
  expect(bytes).toBeGreaterThan(10_000)
  // $1 for a million tokens; nobody gets more than eight bytes into one.
  expect(kept(w) - without).toBeGreaterThan(bytes / 8 / 1_000_000)
})

test('U5-1ar: no call may answer more than it was counted with', async () => {
  const w = await lookingWorld()
  let asked = 0
  w.model.scripts = () => ((asked += 1), step(suggest()))
  w.set({ look: { usdPerDay: 1 } })
  const [request] = await w.look()
  expect(asked).toBe(1)
  expect(request!.maxOutputTokens).toBe(MOST_OUTPUT)
  // $10 for a million tokens out.
  expect(kept(w)).toBeGreaterThanOrEqual((MOST_OUTPUT * 10) / 1_000_000)
  expect(kept(w)).toBeLessThan((MOST_OUTPUT * 10) / 1_000_000 + 0.05)
})
