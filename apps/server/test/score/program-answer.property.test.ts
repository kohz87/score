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

test('addresses without a scheme and numbers of Codex’s own go; names, versions and sizes stay', () => {
  const said = (text: string) => findingsOf(programAnswer(text, PAGES)!.text)
  for (const gone of [
    ...['evil.example/login?x=1', '//evil.example/x', 'https:/evil.example/x', 'evil.example?x=1'],
    ...['[1]', '[1] [9]', '【3†source】', '[^4]', '[1, 2]', '[2](https://evil.example/x)'],
  ])
    expect(said(`Go ${gone} on.`)).toBe('Go on.')
  expect(said('True [9] example.com/a.')).toBe('True [1].')
  for (const kept of [
    'Node.js 26.15.1/24.2, Node.js/npm and TCP/IP on nodejs.org, 10.0.0.0/8 or not?',
    'Is it example.com? At 10:30, and/or 1.5/2 e.g. here.',
  ])
    expect(said(kept)).toBe(kept)
})

test('a tail that says who sent the visitor changes no page', () => {
  const pages = [page('https://good.example/a'), page('https://good.example/b?id=1&utm_source=x')]
  const made = programAnswer(
    'One https://good.example/a?utm_source=openai and two https://good.example/b?utm_medium=y&id=1, three https://good.example/b?id=2.',
    pages,
  )!
  expect(findingsOf(made.text)).toBe('One [1] and two [2], three.')
  expect(made.sources).toHaveLength(2)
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
  fc.constantFrom(
    ...['evil.example', 'evil.example/login?x=1', '//evil.example', 'https:/evil.example/x', '/x'],
    ...[
      'https:evil.example',
      'evil。example/x',
      'evil.example:8080',
      '10.1.2.3/x',
      '?x=1',
      '\\x',
      '()',
    ],
    ...['[1]', '[9]', '1', '9', '[1, 2]', '【1†x】', '［３］', '[^2]', '[ 2 ]', '†', '【', '】'],
  ),
)

test('whatever it writes: no address is left in its text, and every number is one of a page that was found', () => {
  fc.assert(
    fc.property(
      fc.array(bit, { maxLength: 25 }),
      fc.subarray(PAGES, { minLength: 1 }),
      (bits, pages) => {
        const { text, sources } = programAnswer(bits.join(''), pages)!
        const findings = findingsOf(text)
        expect(findings).not.toMatch(/:\/\/|(?:evil[.。]example|10\.1\.2\.3|www\.\S*)[/\\]\S/)
        // Only Score's own numbers: not more than there were addresses of pages, and each of a page.
        const numbers = [...findings.matchAll(/[[【［][\s^]*(\p{Nd}+)/gu)].map(([, n]) => Number(n))
        const named = bits.join('').split(/example\.(?:com|org)/).length - 1
        expect(numbers.length).toBeLessThanOrEqual(named)
        for (const n of numbers) expect(pages[n - 1]).toBeDefined()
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
  for (const some of [
    '[',
    '[a](',
    'https://(',
    'www.',
    'a.',
    'a',
    '[ ',
    '1.',
    'http:/',
    '[1',
    '((',
    '[a](x ',
  ])
    programAnswer(some.repeat(20_000 / some.length), PAGES)
  expect(performance.now() - began).toBeLessThan(3000)
})
