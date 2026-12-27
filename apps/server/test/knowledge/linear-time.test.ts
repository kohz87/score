import fc from 'fast-check'
import matter from 'gray-matter'
import { expect, test } from 'vitest'
import { codeRanges, parseWikilinks } from '../../src/knowledge/links.ts'
import { factsOf, withFact, withoutFact } from '../../src/knowledge/memory/lines.ts'
import {
  allNoteImages,
  findNoteImages,
  forIndex,
  restoreImages,
  validateNoteImages,
} from '../../src/knowledge/note-images.ts'
import { changeTags } from '../../src/knowledge/note-tags.ts'
import { noteTitle, parseNote } from '../../src/knowledge/note.ts'

// One note must never hold up all of Score: an agent or a file from outside can write any text (review of decision 238). Whatever a
// note's text goes through takes time by its length, not by the square of it; and it finds what the old patterns found.

const SIGNS = 252_000
/** The old patterns took from 3 to 48 seconds. Far above what it takes now, for a computer that has other work. */
const MOST_MS = 1500
const [LINE, MARK, BLANK] = [0x2028, 0xfeff, 0xa0].map((one) => String.fromCharCode(one)) as [string, string, string] // prettier-ignore
const UNITS = [
  ...['![](data:', '![', '](data:', '![](data:)', '![a](data:)`a`', '[image 1: ', 'data:a;base64,'],
  ...['- ', '* * ', '> ', '1. ', '- - x\n', '>\n', '  - a\n', '`', '`a`', '```\n', '\\`'],
  ...['# a  ', '# a# ', '# ', '[[', '[[a]]', '\\[[a]]', '---\n', '&a *a\n'],
  ...[' ', '\t', '\n', '\r', LINE, 'a', '=', '_ '],
]
const FRONTS = ['', '# a', '---\n', '![a](data:image/png;base64,AAAA)', '- '.repeat(500)]
const ENDS = ['', 'x', '\n---\nx']
const WAYS: Record<string, (text: string) => unknown> = {
  findNoteImages,
  allNoteImages,
  forIndex,
  validateNoteImages,
  restoreImages: (text) => restoreImages(text, '![a](data:image/png;base64,AAAA)'),
  parseNote,
  noteTitle: (text) => noteTitle('a.md', {}, text),
  parseWikilinks,
  factsOf,
  withoutFact: (text) => withoutFact(text, 'x'),
  withFact: (text) => withFact(text, 'x', 'y'),
  changeTags: (text) => changeTags(text, { add: ['x'], remove: [] }),
}

test.each(Object.keys(WAYS))(
  '%s: a long text of any odd piece takes no longer than its length',
  (name) => {
    for (const unit of UNITS)
      for (const front of FRONTS)
        for (const end of ENDS) {
          const text = front + unit.repeat(SIGNS / unit.length) + end
          const from = performance.now()
          try {
            WAYS[name]!(text)
          } catch {
            // Refused is an answer too.
          }
          const what = JSON.stringify([front.slice(0, 20), unit, end])
          expect(performance.now() - from, what).toBeLessThan(MOST_MS)
        }
  },
  240_000,
)

// ---- what the old patterns found is found, by the patterns themselves ------------------------------------------

const odd = (pieces: string[]) =>
  fc.array(fc.constantFrom(...pieces), { maxLength: 14 }).map((all) => all.join(''))
const OLD_IMAGE = /!\[([^\]\n]*)\]\((data:[^)\s]*)\)/g
const OLD_ANYWHERE = /!\[((?:(?!!\[)[^\]\n])*)\]\((data:[^)\s]*)\)/g
const imageText = odd(['![', '!', '[', ']', '](data:', '](data:a;base64,AA', ')', '(', ' ', '\n', 'x', 'data:', '`', '```\n']) // prettier-ignore
type Found = { start: number; end: number; alt: string; uri: string }
const short = ({ start, end, alt, uri }: Found) => ({ start, end, alt, uri })

test('the same pictures as before', () => {
  const found = (text: string, pattern: RegExp): Found[] =>
    [...text.matchAll(pattern)].map((one) => ({
      ...{ start: one.index, end: one.index + one[0].length },
      ...{ alt: one[1]!, uri: one[2]! },
    }))
  fc.assert(
    fc.property(imageText, (text) => {
      expect(allNoteImages(text).map(short)).toEqual(found(text, OLD_ANYWHERE))
      const code = codeRanges(text)
      const isOutside = ({ start }: Found) =>
        !code.some(([from, to]) => start >= from && start < to)
      expect(findNoteImages(text).map(short)).toEqual(found(text, OLD_IMAGE).filter(isOutside))
    }),
    { numRuns: 20_000 },
  )
})

test('the same title as before', () => {
  const old = (body: string) => {
    const code = codeRanges(body)
    for (const match of body.matchAll(/^# +(.+?)\s*#*\s*$/gm))
      if (!code.some(([from, to]) => match.index >= from && match.index < to))
        return match[1]!.trim()
    return 'file'
  }
  const pieces = ['# ', '#', ' ', '\t', 'a', 'b c', '\n', '\r', LINE, BLANK, '```', '- ', '    ']
  fc.assert(
    fc.property(odd(pieces), (body) => {
      // Code knows only one kind of line end. A heading of that kind of line inside code took the empty line below it along.
      fc.pre(codeRanges(body).length === 0 || !/[\r\u2028]/.test(body))
      expect(noteTitle('x/file.md', {}, body)).toBe(old(body))
    }),
    { numRuns: 20_000 },
  )
})

test('the same properties as before', () => {
  const noScripts = () => {
    throw new Error('no')
  }
  const old = (raw: string) => {
    const block = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)
    if (!block) return { frontmatter: {}, body: raw, prefix: '' }
    try {
      const engines = { js: noScripts, javascript: noScripts, coffee: noScripts, json: JSON.parse }
      const data: unknown = JSON.parse(JSON.stringify(matter(block[0], { engines }).data))
      const isObject = typeof data === 'object' && data !== null && !Array.isArray(data)
      return {
        frontmatter: isObject ? data : {},
        body: raw.slice(block[0].length),
        prefix: block[0],
      }
    } catch {
      return { frontmatter: {}, body: raw, prefix: '' }
    }
  }
  const text = odd(['---\n', '---', '\n---', '\n', '\r\n', '\r', ' ', '#', '# x', 'a: 1\n', 'b: [x, y]\n', '- c\n', 'json', '~', ': ', MARK, '|\n  x\n']) // prettier-ignore
  fc.assert(
    fc.property(fc.boolean(), text, (isBlock, rest) => {
      const raw = isBlock ? `---\n${rest}\n---\nbody` : rest
      expect(parseNote(raw)).toEqual(old(raw))
    }),
    { numRuns: 20_000 },
  )
})
