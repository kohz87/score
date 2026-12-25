import fc from 'fast-check'
import { expect, test } from 'vitest'
import { asWritten, pieces } from '../../src/telegram/split.ts'

// RT.U5-2, 4: what is cut stays whole letters and whole links, and nothing of it is lost.

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' })
const LETTERS = ['a', 'é', 'e\u0301', '👩‍👩‍👧‍👦', '🇩🇪', '👍🏽', '한', '\u0e19\u0e49\u0e33', ' \u0301']
const word = fc.oneof(
  { weight: 6, arbitrary: fc.stringMatching(/^[a-z]{1,9}$/) },
  { weight: 2, arbitrary: fc.array(fc.constantFrom(...LETTERS), { maxLength: 8 }).map((all) => all.join('')) },
  { weight: 1, arbitrary: fc.stringMatching(/^[a-z0-9/]{1,20}$/).map((path) => `https://example.org/${path}`) },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 12 }) },
) // prettier-ignore
const text = fc
  .array(fc.tuple(word, fc.constantFrom(' ', '\n', '\n\n', '  ', '')), { maxLength: 60 })
  .map((all) => all.flat().join(''))
const bare = (one: string) => one.replace(/\s+/g, '')

test('every piece fits, and together they are the text but for the space between them', () => {
  fc.assert(
    fc.property(text, fc.integer({ min: 40, max: 120 }), (whole, max) => {
      const cut = pieces(whole, max)
      for (const piece of cut) {
        expect(piece.length).toBeLessThanOrEqual(max)
        expect(piece.trim()).not.toBe('')
      }
      expect(bare(cut.join(''))).toBe(bare(whole))
      expect(whole.trim().length <= max ? cut.length <= 1 : cut.length > 1 || bare(whole).length <= max).toBe(true) // prettier-ignore
    }),
    { numRuns: 3000 },
  )
})

test('no letter and no link is broken', () => {
  fc.assert(
    fc.property(text, fc.integer({ min: 40, max: 120 }), (whole, max) => {
      const trimmed = whole.trim()
      const starts = new Set([...letters.segment(trimmed)].map(({ index }) => index))
      const links = [...trimmed.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"]+/gi)]
      let at = 0
      for (const piece of pieces(whole, max)) {
        at = trimmed.indexOf(piece, at)
        expect(starts.has(at) || /^\s/.test(trimmed.slice(at - 1, at))).toBe(true)
        const end = at + piece.length
        for (const { index, 0: link } of links)
          if (link.length <= max) {
            expect(index < at && at < index + link.length).toBe(false)
            expect(index < end && end < index + link.length).toBe(false)
          }
        at = end
      }
    }),
    { numRuns: 3000 },
  )
})

// U5-1au: a title of a task or a meeting may be a stranger's, and what a phone makes of it can't be pressed.
const pressed = fc.constantFrom('https://evil.example/x', 'evil.example', 'mei@example.com', '@somebody', '/start', '#tag', '+49 170 1234567', 'tg://resolve?x', '10.0.0.1', 'a.b', '$ABC') // prettier-ignore
const plain = fc.constantFrom(
  'Call',
  'Mei',
  '09:30',
  '•',
  '(3 times)',
  'and',
  '12',
  'more.',
  'Tan’s',
  '50%',
)
test('U5-1au: whatever Telegram would make into a link, a name or a command is marked as written', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.oneof(plain, pressed), fc.constantFrom(' ', '\n')), { maxLength: 150 }),
      (all) => {
        const said = all.flat().join('')
        const marks = asWritten(said)
        expect(marks.length).toBeLessThanOrEqual(100)
        const covered = (from: number, to: number) =>
          marks.some(({ type, offset, length }) => type === 'code' && offset <= from && offset + length >= to) // prettier-ignore
        let at = 0
        for (const [one, space] of all) {
          if (/[@#$/+]\S|[a-z]\.[a-z]|\d\.\d/.test(one)) expect(covered(at, at + one.length), one).toBe(true) // prettier-ignore
          at += one.length + space.length
        }
        for (const { offset, length } of marks) expect(offset + length).toBeLessThanOrEqual(said.length) // prettier-ignore
      },
    ),
    { numRuns: 1000 },
  )
  // Telegram leaves out what comes after a hundred marks.
  const many = 'evil.example • '.repeat(150)
  expect(asWritten(many)).toEqual([{ type: 'code', offset: 0, length: many.length }])
  expect(asWritten('Waits for you\n• “Call Mei” is blocked and waits for you. (3 times)\n• 09:30 Call')).toEqual([]) // prettier-ignore
})
