import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  keptResult,
  RESULT_PREVIEW_BYTES,
  resultPreview,
  STEP_RESULT_BYTES,
} from '../../src/domain/step-results.ts'
import { redact } from '../../src/redact.ts'
import { shapedKey } from '../helpers/made-up-keys.ts'

// RT.U1-13: what is kept of a step's result, past the beginning that the message shows.
const MARK = /\n\[… (\d+) bytes left out …\]\n/
const bytes = (text: string) => Buffer.byteLength(text)
const piece = fc.constantFrom('ok 1 feed\n', 'é', '漢字', '🐈', 'x'.repeat(97), ' ', 'done')
/** Texts around the limit and far over it, of characters of every width. */
const long = fc
  .tuple(fc.array(piece, { minLength: 1, maxLength: 12 }), fc.integer({ min: 1, max: 1200 }))
  .map(([pieces, times]) => pieces.join('').repeat(times))

test('property: a kept result fits, and is the whole text or its start, the bytes left out, and its end', () => {
  fc.assert(
    fc.property(long, (text) => {
      const kept = keptResult(text)
      expect(bytes(kept)).toBeLessThanOrEqual(STEP_RESULT_BYTES)
      if (bytes(text) <= STEP_RESULT_BYTES) {
        expect(kept).toBe(text)
        return
      }
      const mark = MARK.exec(kept)!
      const [head, tail] = [kept.slice(0, mark.index), kept.slice(mark.index + mark[0].length)]
      expect(text.startsWith(head)).toBe(true)
      expect(text.endsWith(tail)).toBe(true)
      expect(bytes(head) + Number(mark[1]) + bytes(tail)).toBe(bytes(text))
      // Nearly all of the room is used, and nothing is cut a second time.
      expect(bytes(kept)).toBeGreaterThan(STEP_RESULT_BYTES - 100)
      expect(keptResult(kept)).toBe(kept)
    }),
    { numRuns: 150 },
  )
})

test('property: a key is taken out before the cut, wherever it stands', () => {
  fc.assert(
    fc.property(shapedKey, fc.integer({ min: 0, max: 20_000 }), (key, at) => {
      const line = 'a line of output\n'
      const filler = line.repeat(1300)
      const text = `${filler.slice(0, at)}\n${key}\n${filler.slice(at)}`
      const kept = keptResult(text)
      // Not a piece of it either: half a key at the cut has no shape any more.
      for (let i = 0; i + 12 <= key.length; i += 4)
        expect(kept.includes(key.slice(i, i + 12))).toBe(false)
      expect(kept.startsWith(redact(text).slice(0, 4000))).toBe(true)
    }),
    { numRuns: 100 },
  )
})

test('the preview stays the first 500 characters at most', () => {
  expect(resultPreview('x'.repeat(5000))).toBe('x'.repeat(RESULT_PREVIEW_BYTES))
  expect(resultPreview('short')).toBe('short')
})
