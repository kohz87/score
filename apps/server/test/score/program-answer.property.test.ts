import { WEB_SOURCES_MAX } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { programAnswer } from '../../src/runtimes/score/program-answer.ts'
import type { ServicePage } from '../../src/runtimes/score/search-services/types.ts'

// What comes of a search through Codex (RT.R3-30), for any text and any pages.

const page = (url: string, snippet: string | null = 'A piece.'): ServicePage => ({
  ...{ url, title: `Page ${url.length}`, age: null, snippet },
})
const PAGES = [
  'https://example.com/a',
  'https://example.com/b_(c)/',
  'http://example.org/?q=1',
].map((url) => page(url))
/** The part the program wrote, without the list of pages that Score adds. */
const findingsOf = (text: string) =>
  text.slice(text.indexOf('\n\n') + 2, text.indexOf('\n\nSources, with a short piece'))

test('an address of a page that was found becomes its number, and every other one goes', () => {
  const made = programAnswer(
    'It is **so**. [https://example.com/b_(c)](https://example.com/b_(c)) And ([notes](http://example.org/?q=1#top)); ' +
      'see [here](https://evil.example/x?leak=1), https://evil.example/y. Or www.evil.example, and https://example.com/a.',
    PAGES,
  )!
  expect(findingsOf(made.text)).toBe('It is **so**. [1] And (notes [2]); see here,. Or, and [3].')
  expect(made.sources.map(({ url }) => url)).toEqual([
    'https://example.com/b_(c)/',
    'http://example.org/?q=1',
    'https://example.com/a',
  ])
})

const bit = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.constantFrom(
    '[',
    ']',
    '(',
    ')',
    '](',
    '<',
    '>',
    'https:',
    '//',
    '://',
    'www.',
    '\u200b',
    '\ue200',
    '\ue201',
    ' ',
  ),
  fc.constantFrom(
    ...PAGES.map(({ url }) => url),
    'https://evil.example/x',
    'ftp://evil.example',
    'javascript:x',
  ),
)

test('whatever it writes: no address is left in its text, and every number is one of a page that was found', () => {
  fc.assert(
    fc.property(
      fc.array(bit, { maxLength: 25 }),
      fc.subarray(PAGES, { minLength: 1 }),
      (bits, pages) => {
        const { text, sources } = programAnswer(bits.join(''), pages)!
        expect(findingsOf(text)).not.toMatch(/:\/\/|evil\.example\/x\)/)
        expect(sources).toHaveLength(pages.length)
        expect(new Set(sources.map(({ url }) => url))).toEqual(new Set(pages.map(({ url }) => url)))
      },
    ),
    { numRuns: 1000 },
  )
})

test('no page, no answer; many pages and a long text stay within the limits of every search', () => {
  expect(programAnswer('I just know it: https://example.com/a', [])).toBeNull()
  expect(
    programAnswer('x', [page('javascript:alert(1)'), page('https://me:pw@example.com/')]),
  ).toBeNull()
  const many = Array.from({ length: 200 }, (_, n) =>
    page(`https://example.com/${n}`, 'y'.repeat(5000)),
  )
  const { text, sources } = programAnswer('z '.repeat(20_000), many)!
  expect(sources).toHaveLength(WEB_SOURCES_MAX)
  expect(findingsOf(text).length).toBeLessThanOrEqual(6001)
  expect(text.length).toBeLessThan(16_000)
  expect(programAnswer('', PAGES)!.text).toContain('There is no summary.')
})

test('a text made to be slow to read is read at once', () => {
  const began = performance.now()
  for (const some of ['[', '[a](', 'https://(', 'www.', '((', '[a](x '])
    programAnswer(some.repeat(20_000 / some.length), PAGES)
  expect(performance.now() - began).toBeLessThan(3000)
})
