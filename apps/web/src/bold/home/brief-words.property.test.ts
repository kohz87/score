import { SUGGESTION_DAYS, type Brief, type SuggestedAction } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { blockOf, countWords, greeting, sinceWords, wholeOf } from './brief-words.ts'
import { brief, suggestion } from './looking-test-helpers.ts'

// U5-1ai: what Home shows of the brief and the suggestions, at any time of day in any place (RT.U5-1, step C).

const ZONES = ['UTC', 'Asia/Singapore', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Kolkata']
const START = Date.UTC(2026, 11, 20)
const HOUR = 3_600_000
const zone = fc.constantFrom(...ZONES)
const hour = fc.integer({ min: 0, max: 24 * 12 })
const dayIn = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(at)

test('U5-1ai: a brief stands on its own day only, a suggestion for its days only, at the newest of both', () => {
  fc.assert(
    fc.property(zone, hour, fc.array(hour, { maxLength: 5 }), hour, (timezone, made, ages, at) => {
      const now = START + at * HOUR
      const madeAt = START + made * HOUR
      const today = brief({
        ...{ at: new Date(madeAt).toISOString(), timezone, day: dayIn(madeAt, timezone) },
      })
      const suggestions = ages.map((age, index) =>
        suggestion(`s${index}`, { at: new Date(START + age * HOUR).toISOString() }),
      )
      const block = blockOf({ today, suggestions }, now)
      const sameDay = dayIn(now, timezone) === today.day
      const open = suggestions.filter(
        (one) => now < Date.parse(one.at) + SUGGESTION_DAYS * 24 * HOUR,
      )
      expect(block?.brief ?? null).toEqual(sameDay ? today : null)
      expect(block?.suggestions ?? []).toEqual(open)
      if (!block) return
      const times = [...(sameDay ? [today.at] : []), ...open.map((one) => one.at)]
      expect(times).toContain(block.at)
      for (const time of times) expect(block.at >= time).toBe(true)
    }),
    { numRuns: 400 },
  )
})

test('U5-1ai: all that a press would use is shown: nothing left out, nothing unseen', () => {
  // A sign that turns the direction, one of no width, and the breaks of a line.
  const text = fc
    .array(
      fc.constantFrom('a', ' ', '\n', '\u202e', '\u200b', '\u2066', 'x'.repeat(300), '<b>', 'é'),
      { minLength: 1, maxLength: 30 },
    )
    .map((all) => `.${all.join('')}`)
  const action: fc.Arbitrary<SuggestedAction> = fc.oneof(
    fc.record({ do: fc.constant('give' as const), agentId: fc.constant('builder'), title: text, text }), // prettier-ignore
    fc.record({ do: fc.constant('task' as const), title: text, text }),
    fc.record({ do: fc.constant('note' as const), path: text, text }),
    fc.record({ do: fc.constant('answer' as const), roomId: fc.constant('r'), roomName: text, text }), // prettier-ignore
  )
  fc.assert(
    fc.property(action, (one) => {
      const shown = wholeOf(one, (id) => id).map(([, value]) => value)
      for (const [key, value] of Object.entries(one)) {
        if (key === 'do' || key === 'roomId') continue
        const said = shown.find(
          (line) =>
            line.replace(/\\u\{([0-9a-f]+)\}/g, (_, code: string) =>
              String.fromCodePoint(parseInt(code, 16)),
            ) === value,
        )
        expect(said).toBeDefined()
        expect(said).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u200b]/)
      }
    }),
    { numRuns: 400 },
  )
})

test('U5-1ai: the folded line counts what still waits, with what the brief had no place for', () => {
  const line = (id: string, over: boolean, count: number) => ({
    id,
    text: id,
    link: null,
    agentId: null,
    over,
    count,
  })
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.boolean(), fc.integer({ min: 1, max: 9 })), { maxLength: 8 }),
      fc.nat(20),
      fc.nat(5),
      (all, more, n) => {
        const made = brief({
          waits: all.map(([over, count], index) => line(`w${index}`, over, count)),
          more: { waits: more, failed: 0, done: 0, today: 0 },
        })
        const waiting = all.reduce((sum, [over, count]) => sum + (over ? 0 : count), more)
        const words = countWords(made, n)
        expect(words.match(/(\d+) needs? you/)?.[1] ?? '0').toBe(String(waiting))
        expect(words.match(/(\d+) suggestions?/)?.[1] ?? '0').toBe(String(n))
      },
    ),
  )
})

test.each<[Partial<Brief>, string]>([
  [{ since: '2026-12-24T00:00:00.000Z' }, 'yesterday'],
  [{ since: '2026-12-25T06:30:00.000Z' }, '06:30'],
  [{ since: '2026-12-21T08:00:00.000Z' }, 'Monday'],
  [{ since: '2026-12-02T08:00:00.000Z' }, '2 December'],
])('U5-1ai: done since when: %o', (change, words) => {
  expect(sinceWords(brief({ day: '2026-12-25', timezone: 'UTC', ...change }))).toBe(words)
})

test('S5-4: the greeting goes by the hour of the zone, at any time of any day', () => {
  fc.assert(
    fc.property(zone, fc.integer({ min: 0, max: 366 * 24 * 60 }), (timezone, minutes) => {
      const now = START + minutes * 60_000
      const clock = new Date(now).toLocaleTimeString('en-GB', { timeZone: timezone })
      const part = clock < '12:00:00' ? 'morning' : clock < '18:00:00' ? 'afternoon' : 'evening'
      expect(greeting(now, timezone)).toBe(`Good ${part}`)
    }),
    { numRuns: 400 },
  )
})
