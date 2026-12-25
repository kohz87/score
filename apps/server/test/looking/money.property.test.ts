import fc from 'fast-check'
import { expect, test } from 'vitest'
import { usedToday } from '../../src/domain/looking/spend.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { step } from '../score/tools-loop-helpers.ts'
import { allRows, lookingWorld, LOOK, suggest } from './world.ts'

// "The limit counts what a call may cost at most before it is sent": over restarts, crashes, two at once, a changed clock and
// any prices, no call goes out that could have made the day dearer than its limit.

engineSuite()
withMemory()

const HOUR = 3_600_000
const op = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('look' as const), calls: fc.integer({ min: 1, max: 4 }), fails: fc.boolean() }) },
  { weight: 1, arbitrary: fc.constant({ do: 'restart' as const }) },
  { weight: 1, arbitrary: fc.constant({ do: 'crash' as const }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('clock' as const), hours: fc.integer({ min: -60, max: 60 }) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('limit' as const), usd: fc.constantFrom(0.05, 0.1, 0.2, 0.5) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('zone' as const), zone: fc.constantFrom('UTC', 'Asia/Tokyo', 'America/Los_Angeles') }) },
) // prettier-ignore

test('no call goes out that could make the day dearer than its limit', async () => {
  let sent = 0
  let refused = 0
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 3, maxLength: 14 }), async (ops) => {
      let w = await lookingWorld()
      let limit = 0.2
      let zone = 'UTC'
      const set = () => w.set({ look: { usdPerDay: limit, timezone: zone } })
      set()
      const watch = () => {
        w.held.onStream = () => {
          sent += 1
          // This one is counted already, at its most, and all of it fits.
          const used = usedToday(w.sqlite, zone, w.now())
          expect(used).toBeLessThanOrEqual(limit + 1e-9)
          const [row] = allRows(w, "SELECT most_usd, limit_day FROM model_calls WHERE outcome = 'started'") // prettier-ignore
          expect(row!['most_usd']).toBeGreaterThan(0.06)
        }
      }
      watch()
      for (const one of ops) {
        if (one.do === 'look') {
          let n = 0
          w.model.scripts = () =>
            one.fails && n + 1 === one.calls
              ? ((n += 1), [{ fail: 'auth' }])
              : ++n < one.calls
                ? step('', { callId: `c${n}`, name: 'rooms_list', args: {} })
                : step(suggest())
          await w.look()
        } else if (one.do === 'restart') await w.restart()
        else if (one.do === 'crash') {
          // In the middle of a call: what it could cost still counts.
          let copied: Awaited<ReturnType<typeof lookingWorld>> | null = null
          const at = w.now()
          let making: Promise<void> | null = null
          const old = w
          w.held.onStream = () => {
            making ??= lookingWorld(old.db, { at }).then((next) => void (copied = next))
          }
          await w.look()
          if (making) await (making as Promise<void>)
          if (copied) {
            w.held.onStream = null
            const before = usedToday(old.sqlite, zone, at)
            await old.close()
            w = copied as typeof w
            await w.server.engine.recover()
            expect(usedToday(w.sqlite, zone, at)).toBeGreaterThanOrEqual(before - 1e-9)
          }
          watch()
        } else if (one.do === 'clock') w.time += one.hours * HOUR
        else {
          if (one.do === 'limit') limit = one.usd
          else zone = one.zone
          set()
        }
        expect(w.errors).toEqual([])
        // One that was refused was never sent: its row says so, or isn't there.
        refused += allRows(w, "SELECT 1 FROM home_looks WHERE outcome = 'limit'").length
      }
      await w.close()
    }),
    { numRuns: 40 },
  )
  expect(sent).toBeGreaterThan(50)
  expect(refused).toBeGreaterThan(5)
}, 240_000)

test('a clock set forward and back gives no more money, and tomorrow does', async () => {
  const w = await lookingWorld()
  w.model.scripts = () => step(suggest())
  w.set({ look: { usdPerDay: 0.1 } })
  const looks = async () => {
    let n = 0
    while ((await w.look()).length > 0) n += 1
    return n
  }
  expect(await looks()).toBeGreaterThan(10)
  w.time += 24 * HOUR
  expect(await looks()).toBeGreaterThan(10)
  const used = usedToday(w.sqlite, 'UTC', w.now())
  w.time -= 24 * HOUR
  expect(await w.look()).toEqual([])
  expect(usedToday(w.sqlite, 'UTC', w.now())).toBeGreaterThan(used)
  w.time += 48 * HOUR
  expect((await w.look()).length).toBe(1)
}, 120_000)

test('two at once share one limit', async () => {
  const w = await lookingWorld()
  w.model.scripts = () => step(suggest())
  w.set({ look: { usdPerDay: 0.1 } })
  await Promise.all([w.server.looking.now('look'), w.server.looking.now('look')])
  // One of each kind at a time: the database says so.
  expect(allRows(w, 'SELECT outcome FROM home_looks')).toEqual([{ outcome: 'done' }])
})

test('at the limit it stops for the day, says so, and goes on when the limit is raised', async () => {
  const w = await lookingWorld()
  w.model.scripts = () => step(suggest())
  w.set({ look: { usdPerDay: 0.05 } })
  expect(await w.look()).toEqual([])
  expect(allRows(w, 'SELECT outcome FROM home_looks')).toEqual([{ outcome: 'limit' }])
  expect(allRows(w, 'SELECT outcome, most_usd FROM model_calls')).toEqual([{ outcome: 'cancelled', most_usd: null }]) // prettier-ignore
  w.time = Date.parse('2026-12-23T10:00:10.000Z')
  await w.tick()
  expect(w.server.provider.requests).toEqual([])
  expect(allRows(w, 'SELECT outcome FROM home_looks')).toHaveLength(1)
  w.set({ look: { ...LOOK, usdPerDay: 0.5 } })
  w.time += HOUR
  await w.tick()
  expect(w.server.provider.requests).toHaveLength(1)
})
