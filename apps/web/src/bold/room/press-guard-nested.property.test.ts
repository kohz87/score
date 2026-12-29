import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { requestPlace } from './press-guard.ts'
import { LONGEST_MS, SETTLE_MS } from './press-places.ts'

// NEW LW-s12 where one request surrounds another: a card with the rows of the others in it, in a panel, and now and then a
// dialog over all of it. A press belongs to the innermost request it is on, and counts exactly when that one isn't grey.

const HEIGHT = 40
const rects = new Map<Element, DOMRect>()
const slotRect = (slot: number, slots = 1) => new DOMRect(0, slot * HEIGHT, 80, slots * HEIGHT - 2)
let hit: (y: number) => Element | null = () => null
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'], // prettier-ignore
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return rects.get(this) ?? new DOMRect()
  })
  document.elementFromPoint = (_x, y) => hit(y)
})
afterEach(() => {
  delete (document as Partial<Document>).elementFromPoint
  document.body.replaceChildren()
  rects.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const step = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constant('press' as const), slot: fc.nat(5) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('new' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('gone' as const), slot: fc.nat(5) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('step' as const), slot: fc.nat(5) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('dialog' as const), slot: fc.nat(5) }) },
)
const steps = fc.array(
  fc.tuple(step, fc.oneof(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 100, max: 900 }))),
  { minLength: 5, maxLength: 40 },
)
const make = (tag: string, into: Element) => into.appendChild(document.createElement(tag))
const marked = (one: Element) => one.hasAttribute('data-settling')
/** Something that can be pressed at a place: whose it is, and what has the mark for it. */
interface Spot {
  id: string
  slot: number
  covered: boolean
  owner: Element
  button: Element
}

test('a press counts exactly when the innermost request it is on isn’t grey, and that one is grey only for a place it came to', async () => {
  const seen = { rowInGreyCard: 0, greyRowInReadyCard: 0, dialog: 0, uncovered: 0, counted: 0 }
  await fc.assert(
    fc.asyncProperty(steps, async (todo) => {
      const now = () => performance.now()
      const panel = make('div', document.body)
      let number = 3
      /** The first is the card, the others are its rows. */
      let ids = ['r1', 'r2', 'r3']
      let dialog: { id: string; slot: number } | null = null
      let spots: Spot[] = []
      let leave: (() => void)[] = []
      const answered: string[] = []
      const left: { slot: number; id: string; at: number; again: boolean }[] = []
      let lastOn: string | null = null
      const came = new Map<string, number>()
      const pressedOn = new Set<string>()
      const card = make('article', panel)
      const body = make('button', card)
      const list = make('ul', card)

      const button = (id: string, one: Element, slot: number) => {
        rects.set(one, slotRect(slot))
        ;(one as HTMLElement).onclick = () => answered.push(id)
        return one
      }
      const place = (id: string, one: Element, fresh = false) => {
        const release = requestPlace(id, fresh)(one)
        if (release) leave.push(release)
      }
      /** Draws it as it is now, and writes down what came where another one stood that could be seen. */
      const draw = async () => {
        leave.forEach((release) => release())
        leave = []
        const next: Spot[] = []
        list.replaceChildren()
        panel.nextElementSibling?.remove()
        card.toggleAttribute('hidden', ids.length === 0)
        rects.set(card, slotRect(0, Math.max(1, ids.length)))
        ids.forEach((id, slot) => {
          const owner = slot === 0 ? card : make('li', list)
          const one = button(id, slot === 0 ? body : make('button', owner), slot)
          if (slot > 0) rects.set(owner, slotRect(slot))
          place(id, owner)
          next.push({ id, slot, covered: dialog !== null, owner, button: one })
        })
        if (dialog) {
          const over = make('dialog', document.body)
          const owner = make('section', over)
          rects.set(owner, slotRect(0, 6))
          const one = button(dialog.id, make('button', owner), dialog.slot)
          place(dialog.id, owner, true)
          next.push({ ...dialog, covered: false, owner, button: one })
        }
        const has = (all: Spot[], { id, slot }: Spot, seenOnly: boolean) =>
          all.some((one) => one.id === id && one.slot === slot && !(seenOnly && one.covered))
        for (const one of spots)
          if (!one.covered && !has(next, one, false))
            left.push({
              ...one,
              at: now(),
              again: one.id === lastOn && !next.some(({ id }) => id === one.id),
            })
        for (const id of [...came.keys()]) if (!next.some((one) => one.id === id)) came.delete(id)
        for (const one of next) {
          if (one.covered || has(spots, one, true)) continue
          const isNew = !spots.some(({ id }) => id === one.id)
          const follows = left.some(
            ({ slot, id, at, again }) =>
              slot === one.slot && (id !== one.id || again) && now() - at < SETTLE_MS,
          )
          if (!follows && !(isNew && one.id === dialog?.id)) continue
          if (has(spots, one, false)) seen.uncovered += 1
          came.set(one.id, now())
          pressedOn.delete(one.id)
        }
        spots = next
        hit = (y) => {
          const slot = Math.floor(y / HEIGHT)
          const spot = spots.find((one) => one.slot === slot && !one.covered)
          if (!spot) return dialog ? document.querySelector('dialog') : panel
          // What is grey lets the pointer through: the children of the card, a whole row, the whole question.
          if (!marked(spot.owner)) return spot.button
          return spot.owner === card ? card : spot.owner.parentElement
        }
        await vi.advanceTimersByTimeAsync(0)
      }
      const check = () => {
        for (const { id, owner } of spots) {
          const since = now() - (came.get(id) ?? -Infinity)
          // The clock of the test and its timers can be a millisecond apart.
          if (since < SETTLE_MS - 1) expect(marked(owner)).toBe(true)
          else if (since > (pressedOn.has(id) ? LONGEST_MS : SETTLE_MS) + 1)
            expect(marked(owner)).toBe(false)
        }
      }

      try {
        await draw()
        for (const [what, wait] of todo) {
          check()
          if (what.kind === 'press') {
            const spot = spots.find((one) => one.slot === what.slot && !one.covered)
            const y = what.slot * HEIGHT + 5
            const target = hit(y)
            if (spot && target) {
              const init = { bubbles: true, cancelable: true, clientX: 5, clientY: y, detail: 1 }
              const before = answered.length
              target.dispatchEvent(new MouseEvent('pointerdown', init))
              lastOn = spot.id
              const ready = !marked(spot.owner)
              target.dispatchEvent(new MouseEvent('click', init))
              expect(answered.slice(before)).toEqual(ready ? [spot.id] : [])
              // By its button too, whatever lies around it: a screen reader and a key find it there.
              if (!ready) {
                pressedOn.add(spot.id)
                ;(spot.button as HTMLElement).click()
                expect(answered.length).toBe(before)
              } else {
                seen.counted += 1
                if (spot.id === dialog?.id) dialog = null
                else ids = ids.filter((id) => id !== spot.id)
              }
              const inCard = spot.slot > 0 && spot.id !== dialog?.id && spot.owner !== card
              if (inCard && ready && marked(card)) seen.rowInGreyCard += 1
              if (inCard && !ready && !marked(card)) seen.greyRowInReadyCard += 1
            }
          } else if (what.kind === 'new') {
            if (ids.length < 6) ids = [...ids, `r${(number += 1)}`]
          } else if (what.kind === 'gone') ids = ids.filter((_, slot) => slot !== what.slot)
          else if (what.kind === 'step' && ids[what.slot]) {
            const id = ids[what.slot]!
            ids = [id, ...ids.filter((one) => one !== id)]
          } else if (what.kind === 'dialog') {
            dialog = dialog ? null : { id: `d${(number += 1)}`, slot: what.slot }
            if (dialog) seen.dialog += 1
          }
          await draw()
          check()
          await vi.advanceTimersByTimeAsync(wait)
        }
      } finally {
        leave.forEach((release) => release())
        document.body.replaceChildren()
        rects.clear()
        await vi.advanceTimersByTimeAsync(3000)
      }
    }),
    { numRuns: 1000 },
  )
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(20)
}, 60_000)
