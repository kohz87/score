import type { BoardItem, BoardLink } from '@score/contract'
import { BoardColourSchema, BoardItemKindSchema, BoardTextSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { YOU } from './board-copy.ts'
import { readingOrder } from './board-geometry.ts'
import { testId } from './board-test-server.ts'
import { fileNameOf, pngSize, PNG_SIDE_MAX } from './export-file.ts'
import { mermaidOf } from './export-mermaid.ts'
import { linesOf, svgOf } from './export-svg.ts'

// U2-5b: texts that people and agents wrote, hostile ones included, are texts in an exported file and nothing else.

const HOSTILE = [
  '</text><script>alert(1)</script>',
  '"]; click n1 "javascript:alert(1)"',
  '%%{init: {"securityLevel": "loose"}}%%',
  ']]><!ENTITY x SYSTEM "file:///etc/passwd">&x;',
  '" onload="alert(1)',
  '`**bold**` $$x^2$$ #quot; &quot; &#34;',
  'one\ntwo\r\nthree\rfour\u2028five\u0085six',
  '  n9 --> n1\nend\nsubgraph x',
  'style n1 fill:url(http://x.example/a)',
  '\u202Eright to left שלום',
  '\x07\x1b[31m\ufffe',
  '',
  ' ',
]
const text = fc
  .oneof(
    fc.constantFrom(...HOSTILE),
    fc.string({ unit: 'binary', maxLength: 80 }),
    fc.string({ unit: fc.constantFrom(...'<>&"\'#%{}[]()`$;\\/-\n ax'), maxLength: 80 }),
    fc.lorem({ maxCount: 40 }),
  )
  .map((typed) => BoardTextSchema.parse(typed))
const boards = fc
  .record({
    cards: fc.array(
      fc.record({
        ...{ x: fc.nat(3_000), y: fc.nat(3_000), text },
        ...{ w: fc.integer({ min: 20, max: 600 }), h: fc.integer({ min: 20, max: 600 }) },
        ...{ kind: fc.constantFrom(...BoardItemKindSchema.options) },
        ...{ colour: fc.constantFrom(...BoardColourSchema.options) },
      }),
      { maxLength: 8 },
    ),
    joined: fc.array(fc.tuple(fc.nat(7), fc.nat(7)), { maxLength: 8 }),
  })
  .map(({ cards, joined }) => {
    const items = cards.map((card, at): BoardItem => {
      const image = { mediaId: testId(), w: card.w, h: card.h }
      return {
        ...{ ...card, id: testId(), textRev: 1, layer: at + 1, by: YOU },
        ...(card.kind === 'image' && { image }),
      }
    })
    const links = joined.flatMap(([a, b]): BoardLink[] => {
      const [from, to] = [items[a]?.id, items[b]?.id]
      return from && to && from !== to ? [{ id: testId(), from, to, by: YOU }] : []
    })
    return { items, links }
  })

/** What a file of XML can hold of a text. */
// eslint-disable-next-line no-control-regex -- these are the ones XML 1.0 forbids
const inXml = (typed: string) => typed.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')

const PNG = 'data:image/png;base64,iVBORw0KGgo='
/** What a file of pictures could give, by mistake or by design. */
const DATA = [
  ...[
    PNG,
    'data:image/jpeg;base64,/9j/4A==',
    'data:image/gif;base64,R0lG',
    'data:image/webp;base64,UklG',
  ],
  ...[
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:text/html;base64,PGI+',
    'https://x.example/a.png',
  ],
  ...[
    'javascript:alert(1)',
    `${PNG}" onload="alert(1)`,
    `${PNG}\n`,
    '/api/media/a',
    '',
    'data:image/png;base64,',
  ],
]

test('an SVG is XML, holds six kinds of element and no code or address, and its text is the board’s', () => {
  fc.assert(
    fc.property(
      boards,
      fc.array(fc.constantFrom(...DATA), { minLength: 8, maxLength: 8 }),
      (board, data) => {
        const pictures = new Map(
          board.items.flatMap(({ image }, at) => (image ? [[image.mediaId, data[at]!]] : [])),
        )
        const { svg } = svgOf(board, undefined, pictures)
        const read = new DOMParser().parseFromString(svg, 'image/svg+xml')
        expect(read.querySelector('parsererror')).toBeNull()
        const all = [...read.documentElement.querySelectorAll('*')]
        const allowed = ['rect', 'line', 'text', 'tspan', 'marker', 'image']
        expect(all.filter(({ localName }) => !allowed.includes(localName))).toEqual([])
        for (const one of [read.documentElement, ...all])
          for (const { name, value } of one.attributes) {
            if (one.localName === 'image' && name === 'href') {
              expect(DATA.slice(0, 4)).toContain(value)
              continue
            }
            expect(name).not.toMatch(/^on|href|style|class/i)
            if (value.includes('url(')) expect(value).toBe('url(#arrow)')
          }
        const good = [...pictures.values()].filter((one) => DATA.indexOf(one) < 4)
        expect(read.querySelectorAll('image')).toHaveLength(good.length)
        const texts = [...read.querySelectorAll('text')].map((one) => one.textContent)
        expect(texts).toEqual(board.items.map((item) => inXml(item.text)))
        expect(read.querySelectorAll('svg > line')).toHaveLength(board.links.length)
      },
    ),
    { numRuns: 300 },
  )
})

test('each line of the Mermaid text is a card or an arrow, whatever the cards say', () => {
  const NODE = /^ {2}n(\d+)\["((?:[^"<>&#`%{}$\\\p{Cc}\u2028\u2029]|#\d+;|<br\/>)+)"\]$/u
  const plain = (coded: string) =>
    coded
      .replaceAll('<br/>', '\n')
      .replace(/#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
  fc.assert(
    fc.property(boards, (board) => {
      const cards = readingOrder(board.items.filter(({ kind }) => kind !== 'frame'))
      const [first, ...lines] = mermaidOf(board).split('\n')
      expect(first).toBe('flowchart LR')
      cards.forEach(({ text: typed }, at) => {
        const [, nth, coded] = NODE.exec(lines[at]!) ?? []
        expect(nth, lines[at]).toBe(String(at + 1))
        const line = typed
          .replace(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/g, '\n')
          .replace(/(?!\n)\p{Cc}/gu, ' ')
        expect(plain(coded!)).toBe(line || ' ')
      })
      const known = new Set(cards.map(({ id }) => id))
      const arrows = lines.slice(cards.length)
      expect(arrows).toHaveLength(
        board.links.filter(({ from, to }) => known.has(from) && known.has(to)).length,
      )
      for (const arrow of arrows) {
        const [, a, b] = /^ {2}n(\d+) --> n(\d+)$/.exec(arrow) ?? []
        for (const end of [a, b]) expect(Number(end)).toBeLessThanOrEqual(cards.length)
      }
    }),
    { numRuns: 300 },
  )
})

test('the lines of a card are its text in pieces that fit', () => {
  const measure = (line: string) => Array.from(line).length
  fc.assert(
    fc.property(text, fc.integer({ min: 1, max: 30 }), fc.nat(6), (typed, width, more) => {
      const most = more + 1
      const { seen, rest } = linesOf(typed, { width, most, bold: false }, measure)
      expect(seen.join('') + rest).toBe(typed)
      expect(seen.length).toBeLessThanOrEqual(most)
      if (rest) expect(seen).toHaveLength(most)
      for (const line of seen) {
        expect(measure(line.replace(/\s+$/u, ''))).toBeLessThanOrEqual(width)
        expect(line.slice(0, -1)).not.toContain('\n')
      }
    }),
    { numRuns: 300 },
  )
  const words = linesOf('Push release/2.4 now', { width: 12, most: 9, bold: false }, measure)
  expect(words.seen).toEqual(['Push ', 'release/2.4 ', 'now'])
})

test('a file name is one that every computer takes', () => {
  const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d) *(?:\.|$)/i
  fc.assert(
    fc.property(
      fc.oneof(
        text,
        fc.constantFrom('CON', 'nul.txt', '../../etc/passwd', '...', 'a\u202Egnp.exe'),
      ),
      (name) => {
        const file = fileNameOf(name, 'svg')
        expect(file).toMatch(/^[^\s.<>:"/\\|?*\p{C}][^<>:"/\\|?*\p{C}]*\.svg$/u)
        expect(file).not.toMatch(RESERVED)
        expect(file).not.toMatch(/[\s.]\.svg$/)
        expect(Array.from(file).length).toBeLessThanOrEqual(70)
      },
    ),
    { numRuns: 300 },
  )
  expect(fileNameOf('Release 2.4 plan', 'png')).toBe('Release 2.4 plan.png')
})

test('a picture is twice the size, and never over 8,000 pixels a side', () => {
  expect(pngSize({ w: 560, h: 380 })).toEqual({ w: 1_120, h: 760, smaller: false })
  expect(pngSize({ w: 4_000, h: 10 })).toEqual({ w: 8_000, h: 20, smaller: false })
  expect(pngSize({ w: 24_080, h: 12_040 })).toEqual({ w: 8_000, h: 4_000, smaller: true })
  fc.assert(
    fc.property(
      fc.integer({ min: 20, max: 24_080 }),
      fc.integer({ min: 20, max: 24_080 }),
      (w, h) => {
        const size = pngSize({ w, h })
        for (const side of [size.w, size.h]) {
          expect(side).toBeGreaterThanOrEqual(1)
          expect(side).toBeLessThanOrEqual(PNG_SIDE_MAX)
        }
      },
    ),
  )
})
