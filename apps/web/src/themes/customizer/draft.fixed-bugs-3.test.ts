import fc from 'fast-check'
import { expect, test } from 'vitest'
import { emptyManifest, sameDraft, type Draft } from './draft.ts'

// 9.4 #9 (0e662fef): replacing an uploaded file at the same path is a change; the draft used to compare only the paths.
const draftWith = (bytes: Uint8Array): Draft => ({
  manifest: emptyManifest('mine', 'Mine'),
  css: '',
  uploads: { 'img/background.webp': bytes },
})

test('two drafts with the same path but different bytes differ; equal bytes do not', () => {
  fc.assert(
    fc.property(
      fc.uint8Array({ minLength: 1, maxLength: 64 }),
      fc.nat(),
      fc.integer({ min: 1, max: 255 }),
      (bytes, at, delta) => {
        expect(sameDraft(draftWith(bytes), draftWith(Uint8Array.from(bytes)))).toBe(true)
        const changed = Uint8Array.from(bytes)
        const i = at % bytes.length
        changed[i] = (changed[i]! + delta) % 256
        expect(sameDraft(draftWith(bytes), draftWith(changed))).toBe(false)
      },
    ),
    { numRuns: 60 },
  )
})
