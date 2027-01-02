import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { keepPlace } from './kept-place.ts'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** A frame in two boxes that scroll; a scroll is heard of when `hear` is called, as by a browser at its next picture. */
function boxes() {
  const [outer, inner, frame] = ['div', 'div', 'iframe'].map((tag) => document.createElement(tag)) as [HTMLElement, HTMLElement, HTMLElement] // prettier-ignore
  outer.append(inner)
  inner.append(frame)
  document.body.append(outer)
  const all = [outer, inner]
  const unheard = new Set<HTMLElement>()
  return {
    frame,
    tops: () => all.map((one) => one.scrollTop),
    move(n: number, top: number) {
      if (all[n]!.scrollTop === top) return
      all[n]!.scrollTop = top
      unheard.add(all[n]!)
    },
    hear() {
      for (const one of unheard) one.dispatchEvent(new Event('scroll'))
      unheard.clear()
    },
  }
}

test('whatever the page scrolled is put back, whether its scroll or its word came first, and the person’s place is kept', () => {
  const step = fc.record({
    ...{ byPage: fc.boolean(), box: fc.nat(1), top: fc.nat(2000), heardFirst: fc.boolean() },
  })
  let clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 20 }), (steps) => {
      const { frame, tops, move, hear } = boxes()
      const kept = keepPlace(frame)
      const meant = [0, 0]
      for (const { byPage, box, top, heardFirst } of steps) {
        clock += 200
        move(box, top)
        if (byPage) {
          // The page tells only of a real move.
          if (top === meant[box]) continue
          if (heardFirst) hear()
          kept.putBack()
        } else meant[box] = top
        hear()
        expect(tops()).toEqual(meant)
      }
      kept.stop()
    }),
    { numRuns: 1000 },
  )
})
