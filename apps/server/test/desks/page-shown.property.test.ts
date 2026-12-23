import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createPagesShown, SAME_PICTURE_MS } from '../../src/desks/page-shown.ts'

// R6-9b: the site beside a picture is the one the browser reported for this picture, or none.

const step = fc.record({
  go: fc.option(fc.constantFrom('https://bank.example/', 'https://form.example/a', ''), {
    nil: undefined,
  }),
  /** The page is drawn, and the picture follows. */
  drawn: fc.boolean(),
  loading: fc.boolean(),
  passes: fc.integer({ min: 0, max: SAME_PICTURE_MS / 4 }),
})

test('R6-9b: an address is told only when the picture was drawn after the browser got there', () => {
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 30 }), (steps) => {
      let now = 0
      const shown = createPagesShown(() => now)
      let [address, picture, onPicture] = ['', 1, '']
      let since = 0
      for (const { go, drawn, loading, passes } of steps) {
        now += passes
        if (go !== undefined && go !== address) [address, since] = [go, now]
        // Asked once a second or faster; the page sees the new address before the picture may change.
        const early = shown.address('writer', picture, { address, loading })
        if (early !== null && now - since < SAME_PICTURE_MS) expect(early).toBe(onPicture)
        if (drawn) [picture, onPicture] = [picture + 1, address]
        const told = shown.address('writer', picture, { address, loading })
        if (loading || address === '') expect(told).toBeNull()
        else if (told !== null && now - since < SAME_PICTURE_MS) expect(told).toBe(onPicture)
        if (drawn && !loading && address !== '') expect(told).toBe(address)
      }
    }),
    { numRuns: 300 },
  )
})

test('a page that draws nothing new is told after a moment, and a key in an address never is', () => {
  let now = 0
  const shown = createPagesShown(() => now)
  const page = (address: string) => ({ address, loading: false })
  shown.address('writer', 7, page('https://form.example/'))
  now = SAME_PICTURE_MS
  expect(shown.address('writer', 7, page('https://form.example/'))).toBe('https://form.example/')
  expect(shown.address('writer', 7, page('https://form.example/b'))).toBeNull()
  // Another desk has its own picture.
  expect(shown.address('editor', 8, page('https://form.example/b'))).toBeNull()
  now *= 2
  const secret = `sk-ant-api03-${'a1B2'.repeat(12)}`
  shown.address('writer', 9, page(`https://form.example/${secret}`))
  now *= 2
  expect(shown.address('writer', 9, page(`https://form.example/${secret}`))).not.toContain(secret)
})
