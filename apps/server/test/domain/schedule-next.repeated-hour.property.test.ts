import fc from 'fast-check'
import { expect, test } from 'vitest'
import { nextFire } from '../../src/domain/schedule-next.ts'

// Review R45 B, 9: when the clocks go back an hour comes twice. Checked against a clock on the wall that is read minute by
// minute, and never against `nextFire` itself.

const MIN = 60_000
const HOUR = 60 * MIN
const iso = (at: number) => new Date(at).toISOString()

/** The minutes on the wall from `from` on, as if the zone were UTC. */
function wallOf(zone: string, from: number, to: number): number[] {
  const format = new Intl.DateTimeFormat('en-US', {
    ...{ timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric' },
    ...{ hour: 'numeric', minute: 'numeric' },
  })
  const all: number[] = []
  for (let at = from; at < to; at += MIN) {
    // Offsets change on a quarter of an hour at the most often.
    if ((at / MIN) % 15 !== 0) {
      all.push(all.at(-1)! + MIN)
      continue
    }
    const parts = Object.fromEntries(
      format.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
    ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>
    all.push(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute))
  }
  return all
}

/** Every zone with a change of the clocks in this time, with the hours around it. */
function changes(from: number, to: number) {
  return Intl.supportedValuesOf('timeZone').flatMap((zone) => {
    const offset = (at: number) => wallOf(zone, at, at + MIN)[0]! - at
    const found: { zone: string; at: number; back: number }[] = []
    for (let at = from; at < to; at += 24 * HOUR) {
      const [before, after] = [offset(at), offset(at + 24 * HOUR)]
      if (before === after) continue
      let [low, high] = [at, at + 24 * HOUR]
      while (high - low > 15 * MIN) {
        const middle = low + Math.floor((high - low) / 2 / (15 * MIN)) * 15 * MIN
        if (offset(middle) === before) low = middle
        else high = middle
      }
      found.push({ zone, at: high, back: before - after })
    }
    return found
  })
}
const CHANGES = changes(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1))

const timesOf = (schedule: string, zone: string, from: number, to: number): string[] => {
  const all: string[] = []
  for (let at = nextFire(schedule, zone, new Date(from - 1)); at && at.getTime() < to;) {
    all.push(at.toISOString())
    at = nextFire(schedule, zone, at)
  }
  return all
}

test('New York, 1 November 2026: every hour and every ten minutes go on through the repeated hour, a fixed time comes once', () => {
  const [from, to] = [Date.parse('2026-11-01T04:30:00Z'), Date.parse('2026-11-01T07:30:00Z')]
  const run = (schedule: string) => timesOf(schedule, 'America/New_York', from, to)
  expect(run('0 * * * *')).toEqual(
    ['05', '06', '07'].map((hour) => `2026-11-01T${hour}:00:00.000Z`),
  )
  expect(run('*/10 * * * *')).toHaveLength(18)
  expect(run('0 */1 * * *')).toHaveLength(3)
  expect(run('0 1 * * *')).toEqual(['2026-11-01T05:00:00.000Z'])
  expect(run('*/30 1 * * *')).toHaveLength(2)
})

test('in every zone, over every change of the clocks of 2026: each minute that fits, once or twice, and nothing else', () => {
  const list = (max: number, maxLength: number) =>
    fc
      .uniqueArray(fc.nat({ max }), { minLength: 1, maxLength })
      .map((values) => ({ text: values.join(','), has: (n: number) => values.includes(n) }))
  const step = (max: number) =>
    fc.integer({ min: 1, max }).map((n) => ({ text: `*/${n}`, has: (at: number) => at % n === 0 }))
  const all = fc.constant({ text: '*', has: () => true })
  const seen = { back: 0, forward: 0, twice: 0, once: 0 }
  expect(CHANGES.length).toBeGreaterThan(150)
  fc.assert(
    fc.property(
      fc.constantFrom(...CHANGES),
      fc.oneof(list(59, 3), step(30)),
      fc.oneof(
        list(5, 3).map((hour) => ({ ...hour, every: false })),
        fc.oneof(all, step(12)).map((hour) => ({ ...hour, every: true })),
      ),
      ({ zone, at, back }, minute, hour) => {
        const [from, to] = [at - 5 * HOUR, at + 5 * HOUR]
        const wall = wallOf(zone, from, to)
        const fits = (time: number) => {
          const date = new Date(time)
          return minute.has(date.getUTCMinutes()) && hour.has(date.getUTCHours())
        }
        const times = new Set<number>()
        let latest = wall[0]! - MIN
        for (const [n, time] of wall.entries()) {
          const now = from + n * MIN
          // Skipped ones come the same minutes after the jump.
          for (let gone = latest + MIN; gone < time; gone += MIN)
            if (fits(gone)) times.add(now + gone - latest - MIN)
          const again = time <= latest
          if (fits(time) && (!again || hour.every)) times.add(now)
          if (fits(time) && again) seen[hour.every ? 'twice' : 'once'] += 1
          latest = Math.max(latest, time)
        }
        const expected = [...times].filter((time) => time < to).sort((a, b) => a - b)
        const text = `${minute.text} ${hour.text} * * *`
        expect(timesOf(text, zone, from, to), `${text} ${zone}`).toEqual(expected.map(iso))
        seen[back > 0 ? 'back' : 'forward'] += 1
      },
    ),
    { numRuns: 400 },
  )
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(50)
})
