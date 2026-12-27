import { APP_NOTE_MAX, APP_PICTURE_SIGN } from '@score/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { allNoteImages, imageBytes, writtenImage } from '../../src/knowledge/note-images.ts'
import { parseNote, parseNotePath } from '../../src/knowledge/note.ts'
import { cutText, shownText, withChanges, type TextChange } from '../../src/phone/api/note-text.ts'
import { fileNameFor, Pace } from '../../src/phone/api/notes-write.ts'
import { ODD, PNG } from './note-helpers.ts'

// What a phone shows and changes of a note, against the bytes of the file (decision 238). The odd notes are also read by the app's
// tests.

const IMAGE = writtenImage('new.png', 'image/png', PNG)
const pieces = [
  '\n', '\r\n', '\r', '---', '---\n', 'title: x\n', '\u0060\u0060\u0060', '![', ']', '(', ')', '](data:', 'data:image/png;base64,AAAA',
  APP_PICTURE_SIGN, '\uFEFF', 'word ', '| a | b |', '- [ ] ', '\t', '👩‍👧', 'مرحبا', '[[x]]', IMAGE,
] // prettier-ignore
const text = fc.array(fc.constantFrom(...pieces), { maxLength: 8 }).map((all) => all.join(''))
const note = fc.oneof(fc.constantFrom(...ODD.map(({ raw }) => raw)), text)
/** Changes in order, at places that don't cut a sign in two. */
const changesOf = (raw: string) => {
  const shown = shownText(parseNote(raw).body).text
  const places = [...shown].reduce((all, sign) => [...all, all.at(-1)! + sign.length], [0])
  return fc
    .array(fc.tuple(fc.nat(), fc.nat(), text, fc.boolean()), { minLength: 1, maxLength: 5 })
    .map((all) => {
      const cuts = all.flatMap(([a, b]) => [a, b]).map((n) => places[n % places.length]!)
      cuts.sort((a, b) => a - b)
      return all.map(([, , insert, withImage], n): TextChange => {
        const plain = insert.replaceAll(APP_PICTURE_SIGN, '')
        return {
          ...{ from: cuts[2 * n]!, to: cuts[2 * n + 1]!, insert: withImage ? plain : insert },
          image: withImage ? IMAGE : undefined,
        }
      })
    })
}
const cases = note.chain((raw) => changesOf(raw).map((changes) => ({ raw, changes })))
/** What the phone has after its own changes. */
function onPhone(shown: string, changes: readonly TextChange[]): string {
  let out = ''
  let at = 0
  for (const { from, to, insert, image } of changes) {
    out += shown.slice(at, from) + insert + (image ? APP_PICTURE_SIGN : '')
    at = to
  }
  return out + shown.slice(at)
}

test.each(ODD)('the shared file says what is shown of: $name', ({ raw, text, pictures }) => {
  const shown = shownText(parseNote(raw).body)
  expect(shown.text).toBe(text)
  expect(shown.images.map(({ at, alt, type, bytes }, n) => ({ at, n, alt, type, bytes }))).toEqual(pictures) // prettier-ignore
  for (const { at } of pictures) expect(text[at]).toBe(APP_PICTURE_SIGN)
})

test('shown text and changes come back to the same bytes', () => {
  fc.assert(
    fc.property(note, fc.nat(), (raw, n) => {
      const { prefix, body } = parseNote(raw)
      const { text: shown, images } = shownText(body)
      // Every place of the text, written over with itself.
      const at = n % (shown.length + 1)
      if (images.some((image) => image.at === at)) return
      const to = Math.min(shown.length, at + (/[\uD800-\uDBFF]/.test(shown[at] ?? '') ? 2 : 1))
      const next = withChanges(raw, [{ from: at, to, insert: shown.slice(at, to) }])
      expect(prefix + next).toBe(raw)
      expect(prefix + withChanges(raw, [{ from: at, to: at, insert: '' }])).toBe(raw)
    }),
    { numRuns: 500 },
  )
})

test('no change through the door alters properties, pictures or other lines', () => {
  let written = 0
  let refused = 0
  fc.assert(
    fc.property(cases, ({ raw, changes }) => {
      const before = parseNote(raw)
      const shown = shownText(before.body)
      let next
      try {
        next = withChanges(raw, changes)
      } catch (error) {
        expect(error).toMatchObject({ status: 422, code: 'not_possible' })
        refused += 1
        return
      }
      written += 1
      const after = parseNote(before.prefix + next)
      expect(after.frontmatter).toEqual(before.frontmatter)
      expect(after.prefix.trimEnd()).toBe(before.prefix.trimEnd())
      const now = shownText(after.body)
      expect(now.text).toBe(onPhone(shown.text, changes))
      // The pictures that no change names are there as they were, byte for byte and in their order.
      const kept = shown.images.filter(({ at }) => !changes.some(({ from, to }) => from <= at && at < to)) // prettier-ignore
      const brought = changes.filter(({ image }) => image).length
      expect(now.images).toHaveLength(kept.length + brought)
      const uris = now.images.map(({ uri }) => uri)
      let from = 0
      for (const { uri } of kept) expect((from = uris.indexOf(uri, from) + 1)).toBeGreaterThan(0)
      // Around the changes nothing moved: the file begins and ends as it did.
      const [first, last] = [changes[0]!, changes.at(-1)!]
      const rawBefore = shownText(before.body.slice(0, first.from)).images.length === 0 ? first.from : 0 // prettier-ignore
      expect(after.body.startsWith(before.body.slice(0, rawBefore))).toBe(true)
      const tail = shown.images.some(({ at }) => at >= last.to) ? '' : shown.text.slice(last.to)
      expect(after.body.endsWith(tail)).toBe(true)
    }),
    { numRuns: 3000 },
  )
  // Both happen, or this would show nothing.
  expect(written).toBeGreaterThan(1000)
  expect(refused).toBeGreaterThan(20)
})

describe('refused, with a sentence', () => {
  const at = (raw: string, from: number, insert: string) => () =>
    withChanges(raw, [{ from, to: from, insert }])
  test('what would become properties', () => {
    expect(at('title: x\n---\nText', 0, '---\n')).toThrow(/as this note’s properties/)
    // A mark at the start alone is none.
    expect(at('Text', 0, '---\n')()).toBe('---\nText')
  })
  test('what would become a picture, or a part of one', () => {
    expect(at('see ](data:image/png;base64,AAAA)', 4, '![a')).toThrow(/photo button/)
    expect(at('', 0, IMAGE)).toThrow(/photo button/)
    // Words before a picture stay words, also an open bracket.
    expect(at(IMAGE, 0, '![a')()).toBe(`![a${IMAGE}`)
    // Code that is opened above a picture and not closed yet doesn't swallow it.
    const open = '```\n'
    expect(shownText(at(`x\n${IMAGE}`, 0, open)()).text).toBe(`${open}x\n${APP_PICTURE_SIGN}`)
  })
  test('half a sign, a place outside, a text that is too long', () => {
    expect(at('👍', 1, 'x')).toThrow(/couldn’t read/)
    expect(at('ab', 3, 'x')).toThrow(/couldn’t read/)
    expect(at('a'.repeat(APP_NOTE_MAX), 5, 'x')).toThrow(/too long for a phone/)
  })
})

test('properties that end with the file stay properties when something is written below them', () => {
  expect(withChanges('---\ntitle: a\n---', [{ from: 0, to: 0, insert: 'Text' }])).toBe('\nText')
  expect(withChanges('---\r\ntitle: a\r\n---', [{ from: 0, to: 0, insert: 'Text' }])).toBe('\r\nText') // prettier-ignore
})

test('a long text is cut, and never in the middle of a sign', () => {
  const cut = cutText('a'.repeat(APP_NOTE_MAX - 1) + '👍👍')
  expect(cut).toBe('a'.repeat(APP_NOTE_MAX - 1))
})

test('a picture is given out only when it is what it says', () => {
  const [good] = allNoteImages(IMAGE)
  expect(imageBytes(good!)).toEqual(PNG)
  for (const wrong of ['image/svg+xml', 'image/gif', 'text/html'])
    expect(imageBytes(allNoteImages(IMAGE.replace('image/png', wrong))[0]!)).toBeNull()
  expect(imageBytes(allNoteImages('![a](data:image/png;base64,abc)')[0]!)).toBeNull()
})

test('any title becomes a name that Knowledge takes', () => {
  fc.assert(
    fc.property(fc.oneof(fc.string({ unit: 'binary', maxLength: 300 }), text), (title) => {
      const path = `${fileNameFor(title)}.md`
      expect(parseNotePath(path)).toBe(path)
      expect(Buffer.byteLength(path)).toBeLessThan(210)
    }),
    { numRuns: 1000 },
  )
  expect(fileNameFor('Plan: a/b.md')).toBe('Plan a b')
  expect(fileNameFor(' .. ')).toBe('Untitled')
})

test('each phone has one save a second: two wait, the next is too many', async () => {
  const waited: number[] = []
  const pace = new Pace(
    () => 5000,
    async (ms) => void waited.push(ms),
  )
  for (let n = 0; n < 3; n += 1) await pace.turn('one')
  expect(waited).toEqual([1000, 2000])
  await expect(pace.turn('one')).rejects.toMatchObject({ status: 429, code: 'busy' })
  await pace.turn('other')
  expect(waited).toHaveLength(2)
})
