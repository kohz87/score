import {
  DIAGRAM_MAX,
  DRAWN_MAX_BYTES,
  drawnBeginning,
  drawnBlock,
  drawnTitle,
  heavySvg,
  SVG_MOST,
} from '@score/contract'
import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// DR-a, DR-b: which blocks of a reply are drawn without a press. The phone's app is tested with the same examples.

const { blocks } = JSON.parse(
  readFileSync(new URL('../fixtures/phone/drawn.json', import.meta.url), 'utf8'),
) as { blocks: { language: string | null; code: string; kind: string | null; title: string }[] }

test('a whole page, a whole SVG and a diagram are drawn, each with its title; a few lines stay code', () => {
  for (const { kind, title, ...block } of blocks) {
    const drawn = drawnBlock(block)
    expect(drawn, block.code).toBe(kind)
    if (drawn) expect(drawnTitle(drawn, block.code)).toBe(title)
  }
  expect(blocks.filter(({ kind }) => kind === null).length).toBeGreaterThan(5)
})

test('what is too large stays code', () => {
  const page = (size: number) => ({ language: 'html', code: `<html>${'x'.repeat(size - 6)}` })
  expect(drawnBlock(page(DRAWN_MAX_BYTES))).toBe('page')
  expect(drawnBlock(page(DRAWN_MAX_BYTES + 1))).toBeNull()
  // Bytes, not letters.
  expect(
    drawnBlock({ language: 'html', code: `<html>${'é'.repeat(DRAWN_MAX_BYTES / 2)}` }),
  ).toBeNull()
  const diagram = (size: number) => ({ language: 'mermaid', code: 'a'.repeat(size) })
  expect(drawnBlock(diagram(DIAGRAM_MAX))).toBe('diagram')
  expect(drawnBlock(diagram(DIAGRAM_MAX + 1))).toBeNull()
})

test('a block that is drawn at the end was going to be from the moment its first tag stood there, and as the same kind', () => {
  const drawn = blocks.filter(({ kind }) => kind !== null)
  fc.assert(
    fc.property(fc.constantFrom(...drawn), fc.nat(400), ({ language, code, kind }, cut) => {
      const begun = drawnBeginning({ language, code: code.slice(0, cut) })
      expect([null, kind]).toContain(begun)
      if (cut >= code.search(/<(?:!doctype html|html|svg)[\s>]/i) + 15) expect(begun).toBe(kind)
    }),
  )
})

test('a title is one line of at most 80 signs, whatever the diagram says', () => {
  const words = fc.string({ unit: 'binary', maxLength: 200 })
  const wrap = fc.constantFrom('pie title ', 'gantt\n title ', '---\ntitle: ', 'accTitle: ')
  fc.assert(
    fc.property(wrap, words, (before, said) => {
      const title = drawnTitle('diagram', `${before}${said}\n---\n`)
      expect(title).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}]/u)
      expect([...title].length).toBeGreaterThan(0)
      expect([...title].length).toBeLessThanOrEqual(80)
    }),
  )
})

const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg">${inside}</svg>`

test('DR-b: a drawing that names itself over and over is too heavy, however few lines it has', () => {
  const levels = (each: (n: number) => string, count = 30) =>
    svg(
      `<g id="a0"><path d="M0 0"/></g>${Array.from({ length: count }, (_, n) => each(n + 1)).join('')}`,
    )
  const uses = levels((n) => `<g id="a${n}">${`<use href="#a${n - 1}"/>`.repeat(10)}</g>`)
  const patterns = levels((n) => `<pattern id='a${n}'>${`<rect fill="url(#a${n - 1})"/>`.repeat(10)}</pattern>`) // prettier-ignore
  const quoted = levels(
    (n) => `<g title=">" id="a${n}">${`<use xlink:href='#a${n - 1}'/>`.repeat(10)}</g>`,
  )
  for (const code of [uses, patterns, quoted]) {
    expect(code.length).toBeLessThan(12_000)
    expect(heavySvg(code)).toBe(true)
    expect(drawnBlock({ language: 'svg', code })).toBeNull()
  }
  const styled = svg(
    `${uses.slice(0, 1500)}<style>path{fill:url(#a4)}</style>${'<path/>'.repeat(40)}`,
  )
  expect(heavySvg(styled)).toBe(true)
  expect(heavySvg('<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>')).toBe(true)
  expect(heavySvg(svg('<path/>'.repeat(SVG_MOST + 1)))).toBe(true)
  // In a circle: a browser draws none of it again.
  expect(heavySvg(svg('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>'))).toBe(false)
})

test('an ordinary chart isn’t, also with gradients, marks and many shapes', () => {
  const marks = '<defs><linearGradient id="g"><stop/><stop/></linearGradient><marker id="m"><path/></marker></defs>' // prettier-ignore
  const shape = '<path fill="url(#g)" marker-end="url(#m)" d="M0 0h9"/><use href="#m"/>'
  expect(heavySvg(svg(marks + shape.repeat(8000)))).toBe(false)
  expect(heavySvg(svg(`${marks}<style>.a{fill:url(#g)}</style>${'<path/>'.repeat(20_000)}`))).toBe(
    false,
  )
})

test('DR-b: the weight is the number of shapes that the names come to', () => {
  // Groups in a row, each of which may name any before it: counted here by writing them all out.
  const groups = fc.array(fc.array(fc.nat(7), { maxLength: 5 }), { minLength: 1, maxLength: 8 })
  fc.assert(
    fc.property(groups, (rows) => {
      const sizes: number[] = []
      rows.forEach((named, n) => {
        sizes.push(1 + named.reduce((sum, one) => sum + 1 + (sizes[one % (n + 1)] ?? 0), 0))
      })
      const code = rows
        .map(
          (named, n) =>
            `<g id="a${n}">${named.map((one) => `<use href="#a${one % (n + 1)}"/>`).join('')}</g>`,
        )
        .join('')
      // Filled up to the limit with plain shapes: one more is too many.
      const own = sizes.reduce((sum, one) => sum + one, 0)
      const rest = SVG_MOST - own - 2
      fc.pre(rest > 0)
      expect(heavySvg(svg(code + '<a/>'.repeat(rest)))).toBe(false)
      expect(heavySvg(svg(code + '<a/>'.repeat(rest + 1)))).toBe(true)
    }),
    { numRuns: 15 },
  )
}, 60_000)

test('looking at a text takes time by its length, whatever is in it', () => {
  const pieces = [
    '<',
    '<a ',
    '"',
    "<a '",
    '<!--',
    '<style>',
    '<a id="',
    'url(#',
    '<g>',
    '</',
    '<![CDATA[',
    'href="#a"',
    '<?xml',
  ]
  for (const piece of pieces) {
    const code = `<svg>${piece.repeat(1_000_000 / piece.length)}</svg>`
    const from = performance.now()
    drawnBlock({ language: 'svg', code })
    drawnBlock({ language: null, code: piece.repeat(1_000_000 / piece.length) })
    expect(performance.now() - from, piece).toBeLessThan(3000)
  }
})
