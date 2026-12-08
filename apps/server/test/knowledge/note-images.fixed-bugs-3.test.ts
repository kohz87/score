import fc from 'fast-check'
import { expect, test } from 'vitest'
import { restoreImages, withPlaceholders } from '../../src/knowledge/note-images.ts'

// audit5-k #1 / S5-002 (7136b3d5): two embedded images with the same label and size must stay distinguishable, so an
// agent that deletes or moves one placeholder never swaps or drops the wrong image.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
// Same length, so the same size label, different bytes.
const variant = (n: number) => PNG.replace('ADUlEQVR42mP8', `ADUlEQVR42mP${'ABCDEFGHIJ'[n % 10]}`)
const img = (alt: string, n: number) => `![${alt}](data:image/png;base64,${variant(n)})`
const alt = fc.constantFrom('same', 'logo', 'chart')

test('what an agent reads restores to exactly the note, even with equal-looking images', () => {
  fc.assert(
    fc.property(fc.array(alt, { minLength: 1, maxLength: 6 }), (alts) => {
      const note = alts.map((a, i) => `line ${i}\n${img(a, i)}\n`).join('')
      expect(restoreImages(withPlaceholders(note), note)).toBe(note)
    }),
    { numRuns: 40 },
  )
})

test('deleting one numbered placeholder removes that image only, whichever it is', () => {
  fc.assert(
    fc.property(fc.array(alt, { minLength: 2, maxLength: 6 }), fc.nat(), (alts, pick) => {
      const drop = pick % alts.length
      const note = alts.map((a, i) => `line ${i}\n${img(a, i)}\n`).join('')
      const lines = withPlaceholders(note).split('\n')
      const at = lines.findIndex((line) => line.startsWith(`[image ${drop + 1}:`))
      lines.splice(at, 1)
      const expected = alts
        .map((a, i) => (i === drop ? `line ${i}\n` : `line ${i}\n${img(a, i)}\n`))
        .join('')
      expect(restoreImages(lines.join('\n'), note)).toBe(expected)
    }),
    { numRuns: 40 },
  )
})
