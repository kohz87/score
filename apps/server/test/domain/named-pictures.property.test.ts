import { namedKind, namedPictures, pictureName } from '@score/contract'
import fc from 'fast-check'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { namedIn } from '../../src/phone/api/drawn-named.ts'

// DR-c: where the pictures of a reply stand in its text, against a real CommonMark reader.

type Drawn = { from: number; to: number; words: string; kind: string; name: string | null; why?: string } // prettier-ignore
const { texts } = JSON.parse(
  readFileSync(new URL('../fixtures/phone/drawn.json', import.meta.url), 'utf8'),
) as { texts: { text: string; drawn: Drawn[] }[] }
const message = (text: string, more = {}) =>
  ({ id: 'm', author: { kind: 'agent', agentId: 'coder' }, parts: [{ kind: 'text', text }], streaming: false, ...more }) as never // prettier-ignore

test('the examples that the phone’s app is tested with', () => {
  for (const { text, drawn } of texts) {
    const found = [...namedIn(message(text)).values()].flat()
    expect(found, text).toEqual(drawn.map((one, n) => ({ n, ...one })))
  }
})

test('none in the person’s own words, in words of others, or while the reply is written', () => {
  const text = '![x](a.png)'
  expect(namedIn(message(text)).size).toBe(1)
  expect(namedIn(message(text, { author: { kind: 'user' } })).size).toBe(0)
  expect(namedIn(message(text, { streaming: true })).size).toBe(0)
  expect(namedIn(message('', { parts: [{ kind: 'text', text, strangers: true }] })).size).toBe(0)
})

test('numbers go on over the parts of a message, and end at 50', () => {
  const parts = [3, 60, 2].map((count) => ({ kind: 'text', text: '![x](a.png) '.repeat(count) }))
  const found = [...namedIn(message('', { parts })).values()]
  expect(found.map(({ length }) => length)).toEqual([3, 47])
  expect(found.flat().map(({ n }) => n)).toEqual(Array.from({ length: 50 }, (_, n) => n))
})

type Node = { type: string; url?: string; alt?: string; children?: Node[]; position?: { start: { offset: number }; end: { offset: number } } } // prettier-ignore
function oracle(text: string) {
  const found: object[] = []
  const walk = (node: Node) => {
    if (node.type === 'image') {
      const { start, end } = node.position!
      found.push({ from: start.offset, to: end.offset, words: node.alt, written: node.url })
    }
    node.children?.forEach(walk)
  }
  walk(fromMarkdown(text) as Node)
  return found
}
const piece = fc.constantFrom(
  ...[
    '![a](b.png)',
    '![a b](<c d.svg>)',
    '![a](b.html "T")',
    '![a](x(1).png)',
    '![](e.gif)',
    '\\',
    '`',
    '``',
    '\n',
    '\n\n',
    ' ',
  ],
  ...[
    'words ',
    '!',
    '![',
    '](',
    '```\n',
    '~~~\n',
    '    ',
    '> ',
    '- ',
    '# ',
    '![a](b)',
    '\\![a](b.png)',
    "![a](b.png 'T')",
  ],
)

test('DR-c: pictures are found where CommonMark finds them, and in no code', () => {
  let seen = 0
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 14 }), (pieces) => {
      const text = pieces.join('')
      // Ours takes a name with spaces, as models write it, and no name that goes over a line.
      fc.pre(!/\]\([^)\n]*(?:\n|$)/.test(text) && !/\]\((?![^)\s]*(?:\)| ["'])|<)/.test(text))
      const found = namedPictures(text)
      seen += found.length
      expect(found).toEqual(oracle(text))
    }),
    { numRuns: 20_000 },
  )
  expect(seen).toBeGreaterThan(1000)
})

test('a place is always the whole of one picture, in order, whatever the text', () => {
  fc.assert(
    fc.property(
      fc.array(fc.oneof(piece, fc.string({ unit: 'grapheme', maxLength: 5 }))),
      (pieces) => {
        const text = pieces.join('')
        let end = 0
        for (const { from, to } of namedPictures(text)) {
          expect(from).toBeGreaterThanOrEqual(end)
          expect(text.slice(from, to)).toMatch(/^!\[.*\]\(.*\)$/s)
          end = to
        }
      },
    ),
  )
})

test('what stands behind a whole name isn’t part of it, and the ending says the kind', () => {
  expect(pictureName('a%20b.svg?v=2#x')).toBe('a b.svg')
  expect(pictureName('shot#1.png')).toBe('shot#1.png')
  expect(pictureName('100%.png')).toBe('100%.png')
  expect(['a.SVG', 'a.htm', 'a.HTML', 'a.png', 'a'].map(namedKind)).toEqual(['drawing', 'page', 'page', 'picture', 'picture']) // prettier-ignore
})

test('looking takes time by the length of the text', () => {
  for (const one of ['![', '![a](', '`', '![a](b', '[', '![[', '\\', '![a](<b', '![a](b "']) {
    const from = performance.now()
    namedPictures(one.repeat(200_000 / one.length))
    namedPictures(Array.from({ length: 600 }, (_, n) => one + '`'.repeat(n + 1)).join(' '))
    expect(performance.now() - from, one).toBeLessThan(3000)
  }
})
