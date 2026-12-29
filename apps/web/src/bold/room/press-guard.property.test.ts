import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { requestPlace } from './press-guard.ts'
import { LONGEST_MS, SETTLE_MS } from './press-places.ts'

// NEW LW-s12, by what a person sees and does: requests come one after another to the same spot, and somebody presses there in
// any rhythm, with the click count a browser would give. What looks ready counts, and nothing else does.

const CLICK_MS = 500
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'], // prettier-ignore
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 80, 40),
  )
})
afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const rhythm = fc.oneof(
  fc.constantFrom(150, 300, 420).map((gap) => () => gap),
  fc.array(fc.integer({ min: 20, max: 900 }), { minLength: 5, maxLength: 5 }).map((gaps) => (n: number) => gaps[n % 5]!), // prettier-ignore
)

test('what looks ready counts, whatever the click count; nothing that came less than the wait ago does; no wait is longer than the longest', async () => {
  const seen = { counted: 0, ignored: 0, byManyClicks: 0 }
  await fc.assert(
    fc.asyncProperty(
      rhythm,
      fc.integer({ min: 0, max: 18 }),
      fc.integer({ min: 0, max: 200 }),
      fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 800 })),
      fc.boolean(),
      async (gap, held, goes, comes, sameButton) => {
        const now = () => performance.now()
        const card = document.createElement('article')
        let button = card.appendChild(document.createElement('button'))
        document.body.append(card)
        let release: (() => void) | undefined
        let current: string | null = null
        let came = -Infinity
        let leftAt = -Infinity
        let number = 0
        const answered: string[] = []
        const come = () => {
          if (!sameButton) {
            button.remove()
            button = card.appendChild(document.createElement('button'))
          }
          const id = `r${(number += 1)}`
          current = id
          came = now()
          button.onclick = () => {
            answered.push(id)
            button.onclick = null
            setTimeout(leave, goes)
          }
          release = requestPlace(id)(card) ?? undefined
        }
        const leave = () => {
          release!()
          release = undefined
          current = null
          leftAt = now()
          if (comes === 0) come()
          else setTimeout(come, comes)
        }
        /** Time goes by, and at every moment nothing is grey for longer than the longest wait. */
        const pass = async (ms: number) => {
          for (let gone = 0; gone < ms; gone += 10) {
            await vi.advanceTimersByTimeAsync(Math.min(10, ms - gone))
            if (current && card.hasAttribute('data-settling'))
              expect(now() - came).toBeLessThanOrEqual(LONGEST_MS)
          }
        }
        try {
          come()
          await pass(20)
          let clicks = 0
          let last = -Infinity
          for (let n = 0; n < 16; n += 1) {
            clicks = now() - last < CLICK_MS ? clicks + 1 : 1
            last = now()
            const on: { id: string | null; open: boolean } = {
              id: current,
              open: button.onclick !== null,
            }
            const ready = on.id !== null && !card.hasAttribute('data-settling')
            // It stands where another one stood less than the wait before it came.
            const late = came - leftAt < SETTLE_MS && now() - came < SETTLE_MS
            const init = { bubbles: true, cancelable: true, clientX: 5, clientY: 5, detail: clicks }
            const target: Element = on.id === null ? document.body : button
            target.dispatchEvent(new MouseEvent('pointerdown', init))
            await pass(held)
            const before = answered.length
            if (target.isConnected) target.dispatchEvent(new MouseEvent('click', init))
            const counted = answered.length > before
            if (on.open && current === on.id && on.id !== null) expect(counted).toBe(ready)
            else expect(counted).toBe(false)
            if (late) expect(counted).toBe(false)
            if (counted) {
              seen.counted += 1
              if (clicks > 1) seen.byManyClicks += 1
            } else if (on.id !== null && !ready) seen.ignored += 1
            await pass(gap(n) - held)
          }
        } finally {
          vi.clearAllTimers()
          release?.()
          card.remove()
          await vi.advanceTimersByTimeAsync(2000)
        }
      },
    ),
    { numRuns: 150 },
  )
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(50)
}, 60_000)
