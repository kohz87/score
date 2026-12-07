import fc from 'fast-check'
import { expect, test } from 'vitest'
import { renderMarkdown } from '../src/shares/markdown.ts'

// audit5-g 76fccb27: nested quotes recurse; past a fixed depth the markers stay as escaped text.

test('quote nesting of any depth renders, keeps its text, and opens at most 8 blockquotes', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 3000 }),
      fc.constantFrom('>', '> ', '>>'),
      fc.stringMatching(/^[a-z]{1,10}$/),
      (depth, marker, word) => {
        const html = renderMarkdown(`${marker.repeat(depth)} ${word}`)
        expect(html).toContain(word)
        expect((html.match(/<blockquote>/g) ?? []).length).toBeLessThanOrEqual(8)
        expect((html.match(/<blockquote>/g) ?? []).length).toBe(
          (html.match(/<\/blockquote>/g) ?? []).length,
        )
      },
    ),
    { numRuns: 40 },
  )
})
