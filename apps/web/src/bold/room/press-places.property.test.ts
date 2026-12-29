import fc from 'fast-check'
import { expect, test } from 'vitest'
import { LONGEST_MS, pressPlaces, SETTLE_MS, type Box, type Standing } from './press-places.ts'

// NEW LW-s12, over the whole page: any requests anywhere, coming, going and changing places, and the keyboard among them.
// The page is a row of cells. What each cell went through is written down on its own, without the rule of the code.

const CELLS = 6
const IDS = ['a', 'b', 'c', 'd'] as const
const box = (cell: number): Box => ({ left: cell * 10, top: 0, right: cell * 10 + 9, bottom: 9 })

/** Which request can be pressed in each cell, if any. */
const page = fc.array(fc.option(fc.constantFrom(...IDS), { nil: null }), {
  minLength: CELLS,
  maxLength: CELLS,
})
const step = fc.record({
  page,
  /** The person scrolls: the same requests, in other places, and no request that went. */
  scroll: fc.boolean(),
  wait: fc.oneof(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 0, max: 700 })),
  focus: fc.option(fc.constantFrom(...IDS), { nil: null }),
  /** What the last press before it was on. */
  on: fc.option(fc.constantFrom(...IDS), { nil: null }),
  /** It is another page, opened from beside the requests. */
  turned: fc.boolean(),
})
type Id = (typeof IDS)[number]
type Page = readonly (Id | null)[]
const standing = (now: Page): Standing[] =>
  [...new Set(now.filter((id) => id !== null))].map((id) => ({
    id,
    boxes: now.flatMap((one, cell) => (one === id ? [box(cell)] : [])),
  }))

test('a press never answers what came less than the wait ago to a place that another one had just left; anything else counts at once', () => {
  let held = 0
  let atOnce = 0
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 16 }), (steps) => {
      const places = pressPlaces()
      let now = 1000
      let before: Page = Array.from({ length: CELLS }, () => null)
      let focus: Id | null = null
      let focusGone = -Infinity
      /** Per cell: who left it and when. Per request: when it last came where another had just been. */
      const leftBy = Array.from({ length: CELLS }, () => [] as { id: string; at: number; again: boolean }[]) // prettier-ignore
      const came = new Map<Id, number>()
      for (const next of steps) {
        if (next.turned) {
          places.forget()
          before = before.map(() => null)
          leftBy.forEach((cell) => cell.splice(0))
        }
        const same = new Set(before.filter(Boolean))
        // Scrolling brings no request and takes none away.
        const scrolls = next.scroll && [...same].every((id) => next.page.includes(id)) && next.page.every((id) => id === null || same.has(id)) // prettier-ignore
        const there = new Set(next.page.filter((id) => id !== null))
        const nextFocus = next.focus !== null && there.has(next.focus) ? next.focus : null
        if (!scrolls)
          before.forEach((id, cell) => {
            if (id !== null && id !== next.page[cell])
              leftBy[cell]!.push({ id, at: now, again: !there.has(id) && id === next.on })
          })
        for (const id of [...came.keys()]) if (!there.has(id)) came.delete(id)
        next.page.forEach((id, cell) => {
          if (id === null || id === before[cell]) return
          if (leftBy[cell]!.some((one) => (one.id !== id || one.again) && now - one.at < SETTLE_MS))
            came.set(id, now)
        })
        if (focus !== null && !there.has(focus)) focusGone = now
        if (nextFocus !== null && nextFocus !== focus && now - focusGone < SETTLE_MS)
          came.set(nextFocus, now)
        focus = nextFocus
        before = next.page

        places.look(now, standing(next.page), nextFocus, scrolls ? 'scroll' : 'requests', next.on) // prettier-ignore
        for (const later of [0, next.wait]) {
          for (const id of there) {
            const waits = now + later - (came.get(id) ?? -Infinity) < SETTLE_MS
            expect(places.waits(id, now + later)).toBe(waits)
            if (waits) held += 1
            else atOnce += 1
          }
        }
        now += next.wait
      }
    }),
    { numRuns: 2000 },
  )
  // Both happened, often.
  expect(held).toBeGreaterThan(1000)
  expect(atOnce).toBeGreaterThan(1000)
})

test('pressing on while it waits makes it wait longer, up to the longest wait and no further', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 499 }), { maxLength: 12 }), (gaps) => {
      const places = pressPlaces()
      places.look(0, [{ id: 'a', boxes: [box(0)] }], null, 'requests')
      places.look(100, [{ id: 'b', boxes: [box(0)] }], null, 'requests')
      let now = 100
      let ends = 100 + SETTLE_MS
      for (const gap of gaps) {
        now += gap
        expect(places.waits('b', now)).toBe(now < ends)
        if (now < ends) ends = Math.min(now + SETTLE_MS, 100 + LONGEST_MS)
        places.pressed('b', now)
      }
      expect(places.waits('b', ends)).toBe(false)
      expect(places.waits('b', 100 + LONGEST_MS)).toBe(false)
    }),
  )
})

test('five go and one comes every 300 ms: only what comes into a place just left waits, and the first card never', () => {
  const places = pressPlaces()
  const list = (ids: string[]) => ids.map((id, at) => ({ id, boxes: [box(at)] }))
  let ids = ['card', 'r1', 'r2', 'r3', 'r4', 'r5']
  places.look(0, list(ids), null, 'requests')
  ids = ['card']
  places.look(100, list(ids), null, 'requests')
  for (let n = 1; n <= 7; n += 1) {
    const now = 100 + n * 300
    ids = [...ids, `new-${n}`]
    places.look(now, list(ids), null, 'requests')
    expect(places.waits('card', now)).toBe(false)
    // 300 ms after the five went the first one comes into one of their places; 600 ms after, nobody remembers.
    expect(places.waits(`new-${n}`, now)).toBe(n === 1)
  }
  expect(places.waits('new-1', 900)).toBe(false)
})

test('what a change moves a moment later is held too; what moves long after it is not', () => {
  for (const [later, waits] of [
    [200, true],
    [600, false],
  ] as const) {
    const places = pressPlaces()
    const at = (id: string, cell: number) => ({ id, boxes: [box(cell)] })
    places.look(0, [at('a', 0), at('b', 1), at('c', 2)], null, 'requests')
    places.look(10, [at('b', 1), at('c', 2)], null, 'requests')
    places.look(10 + later, [at('b', 0), at('c', 1)], null, 'layout')
    expect(places.waits('b', 10 + later)).toBe(waits)
    expect(places.waits('c', 10 + later)).toBe(waits)
  }
})

test('one that comes over what a person is doing waits wherever it comes', () => {
  const places = pressPlaces()
  const ask = [{ id: 'ask', boxes: [box(3)], fresh: true }]
  places.look(0, ask, null, 'requests')
  places.look(100, ask, null, 'layout')
  expect(places.waits('ask', 499)).toBe(true)
  expect(places.waits('ask', 500)).toBe(false)
})
