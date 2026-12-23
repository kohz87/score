import fc from 'fast-check'
import { expect, test } from 'vitest'
import { splitAtFiles } from './markdown-files.ts'

// RT.U1-22: file names in plain words.
const files = (text: string) =>
  splitAtFiles(text)
    .filter(({ file }) => file)
    .map((piece) => piece.text)

test('a name is found without the brackets and the full stop around it', () => {
  expect(files('Open /workspace/coffee.html. Or (docs/plan.md), "a.csv": done.')).toEqual([
    ...['/workspace/coffee.html', 'docs/plan.md', 'a.csv'],
  ])
  expect(files('See https://example.com/a.html, example.com, e.g. Node.js or 3.5')).toEqual([])
})

test('U22-m: the pieces put together are the text, whatever it is', () => {
  const bit = fc.constantFrom('a.html', '/workspace/x.md', '(', ')', '.', ', ', ' ', '\n', 'b/c.py:6', '“', 'é.txt', '…', '[') // prettier-ignore
  const text = fc.oneof(
    fc.string({ unit: 'binary' }),
    fc.array(bit).map((all) => all.join('')),
  )
  fc.assert(
    fc.property(text, (words) => {
      const pieces = splitAtFiles(words)
      expect(pieces.map((piece) => piece.text).join('')).toBe(words)
      expect(pieces.every((piece) => piece.text !== '')).toBe(true)
    }),
    { numRuns: 1000 },
  )
  const begin = performance.now()
  for (const bad of ['(', '.', ')', 'a.', '[.']) splitAtFiles(bad.repeat(50_000))
  expect(performance.now() - begin).toBeLessThan(1000)
})
