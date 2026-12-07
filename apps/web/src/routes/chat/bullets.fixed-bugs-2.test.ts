import fc from 'fast-check'
import { expect, test } from 'vitest'
import { normalizeBullets } from './bullets.ts'

// 80624f5c (owner report): replies written with bullet characters render as lists, not one run-on paragraph.

const BULLETS = ['•', '◦', '▪', '▫', '‣', '⁃', '●', '○', '■', '□', '·', '∙'] as const
const word = fc.stringMatching(/^[a-z]{1,8}$/)
const indent = fc.constantFrom('', '  ', '    ', '\t')

test('every bullet line outside a fence becomes a dash item and keeps its indentation and text', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(indent, fc.constantFrom(...BULLETS), word), { minLength: 1, maxLength: 8 }),
      (items) => {
        const input = items.map(([pad, bullet, text]) => `${pad}${bullet} ${text}`).join('\n')
        const expected = items.map(([pad, , text]) => `${pad}- ${text}`).join('\n')
        expect(normalizeBullets(input)).toBe(expected)
      },
    ),
    { numRuns: 80 },
  )
})

test('fenced code is left byte for byte, and the pass is idempotent', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.constantFrom(...BULLETS), word), { minLength: 1, maxLength: 5 }),
      fc.constantFrom('```', '````', '~~~'),
      word,
      (inside, fence, after) => {
        const code = inside.map(([bullet, text]) => `${bullet} ${text}`).join('\n')
        const input = `${fence}\n${code}\n${fence}\n• ${after}`
        const once = normalizeBullets(input)
        expect(once).toBe(`${fence}\n${code}\n${fence}\n- ${after}`)
        expect(normalizeBullets(once)).toBe(once)
      },
    ),
    { numRuns: 60 },
  )
})
