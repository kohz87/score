import fc from 'fast-check'
import { expect, test } from 'vitest'
import { cutPlaces } from './cut-text.ts'

const halves = (text: string, place: number) => {
  const [at] = cutPlaces(text, [place])
  return [text.slice(0, at), text.slice(at)]
}

test('a line stands before the next paragraph, at the start or at the end', () => {
  const text = 'The page is built.\n\nNow the tests.\n\nDone.'
  expect(halves(text, 18)).toEqual(['The page is built.\n\n', 'Now the tests.\n\nDone.'])
  // Counted with the empty line already, or within the paragraph before it.
  expect(halves(text, 20)[1]).toBe('Now the tests.\n\nDone.')
  expect(halves(text, 5)[1]).toBe('Now the tests.\n\nDone.')
  expect(halves(text, 0)).toEqual(['', text])
  expect(halves(text, 39)).toEqual([text, ''])
  // The finished text is shorter than the one that was counted.
  expect(halves(text, 9_000)).toEqual([text, ''])
})

test('never within code, nor between an item of a list and what belongs to it', () => {
  const code = 'Look:\n\n```js\na\n\nb\n```\n\nAfter.'
  expect(halves(code, 12)[1]).toBe('After.')
  const list = '- one\n\n  more of one\n\nAfter.'
  expect(halves(list, 3)[1]).toBe('After.')
  const longer = '````\n```\n\nx\n````\n\nAfter.'
  expect(halves(longer, 6)[1]).toBe('After.')
})

test('nothing of a text is lost, and places keep their order', () => {
  const line = fc.constantFrom('', 'words', '```', '~~~', '  more', '- item')
  fc.assert(
    fc.property(fc.array(line), fc.array(fc.nat(80)), (lines, places) => {
      const text = lines.join('\n')
      const sorted = [...places].sort((a, b) => a - b)
      const cuts = cutPlaces(text, sorted)
      expect(cuts).toEqual([...cuts].sort((a, b) => a - b))
      cuts.forEach((cut, index) => {
        expect(cut).toBeLessThanOrEqual(text.length)
        expect(cut).toBeGreaterThanOrEqual(Math.min(sorted[index]!, text.length))
      })
    }),
  )
})
