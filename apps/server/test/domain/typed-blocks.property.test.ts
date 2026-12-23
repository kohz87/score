import {
  fencedBlocks,
  NESTED_MAX,
  typedBlocks,
  typedBlockTitle,
  type MessagePart,
} from '@score/contract'
import fc from 'fast-check'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { expect, test } from 'vitest'

// U21-a: the one function that counts the code blocks of a message, against a real CommonMark reader.

type Node = {
  type: string
  lang?: string | null
  value?: string
  children?: Node[]
  position?: unknown
}
/** Every fenced block of the text as the reader sees it; one without a fence has no language and is told by its source. */
function oracle(text: string) {
  const found: { language: string | null; code: string }[] = []
  const walk = (node: Node) => {
    if (node.type === 'code') {
      const { start } = node.position as { start: { offset: number } }
      const [first] = text.slice(start.offset).trimStart().split(/\r?\n/)
      if (!/^(?:`{3}|~{3})/.test(first!)) return
      // Of a tab that is partly the list's the reader gives the place before the tab, as it does for code by indent. That
      // one has the fence in its own text.
      const byIndent = /^\s/.test(text.slice(start.offset))
      if (byIndent && (node.value ?? '').trimStart().split(/\r?\n/)[0] === first) return
      const language = /^[\w+#.-]+/.exec(node.lang ?? '')?.[0] ?? null
      found.push({ language, code: (node.value ?? '').replace(/\r\n?/g, '\n') })
    }
    node.children?.forEach(walk)
  }
  walk(fromMarkdown(text) as Node)
  return found
}

const FENCES = ['```', '````', '~~~', '~~~~~']
// No line begins with a tag: raw HTML swallows fences up to an empty line, and `fencedBlocks` still counts those. The web shows
// no block there, so it offers nothing (typed-code.property.test.tsx).
const line = fc.oneof(
  fc.constantFrom(
    'a <b>page</b>',
    'words',
    '',
    '',
    '  two in',
    '    four in',
    '# Head',
    '---',
    '| a | b |',
    '•  dot',
  ),
  fc
    .tuple(
      fc.constantFrom(...FENCES),
      fc.constantFrom('', '', 'html', ' html', 'svg', 'html x=`1`', 'js', 'html '),
    )
    .map(([fence, info]) => fence + info),
  fc.constantFrom('1. ', '2. ', '- ', '10) ', '* ').map((marker) => `${marker}item`),
)
const prefix = fc.constantFrom(
  '',
  '',
  '',
  ' ',
  '   ',
  '    ',
  '> ',
  '>',
  '> > ',
  '- ',
  '1. ',
  '  ',
  '- > ',
  '> - ',
)
const text = fc
  .tuple(
    fc.array(
      fc.tuple(prefix, line).map(([before, words]) => before + words),
      { maxLength: 14 },
    ),
    fc.constantFrom('\n', '\r\n'),
    fc.boolean(),
  )
  .map(([lines, end, last]) => lines.join(end) + (last ? end : ''))

test('U21-a: fences, nested, of tildes, indented, left open, in lists and quotes, are read as CommonMark reads them', () => {
  fc.assert(
    fc.property(text, (words) => {
      // Not compared: a line four columns in right after a quote. This reader then takes other lists than CommonMark does.
      fc.pre(!/^ *>.*\r?\n {4}/m.test(words))
      // What is empty at the end is left out on both sides, as `typedBlockLike` does.
      const ends = (blocks: ReturnType<typeof oracle>) =>
        blocks.map(({ language, code }) => ({ language, code: code.trimEnd() }))
      expect(ends(fencedBlocks(words))).toEqual(ends(oracle(words)))
    }),
    { numRuns: 5000 },
  )
})

test('blocks are numbered over the texts of a message, and one left open ends with its own text', () => {
  const parts: MessagePart[] = [
    { kind: 'text', text: '```html\n<b>open' },
    { kind: 'thinking', text: '```html\nno\n```' },
    { kind: 'text', text: 'Then\n```svg\n<svg/>\n```\n```\nplain\n```' },
  ]
  expect(typedBlocks(parts)).toEqual([
    { n: 1, language: 'html', code: '<b>open' },
    { n: 2, language: 'svg', code: '<svg/>' },
    { n: 3, language: null, code: 'plain' },
  ])
})

test('a page is called by its title, in one line of a sensible length, whatever stands in it', () => {
  expect(typedBlockTitle('page', '<TITLE lang="en"> Harbour\n &amp; walk </TITLE>')).toBe(
    'Harbour & walk',
  )
  expect(typedBlockTitle('page', '<title> </title>')).toBe('Page')
  expect(typedBlockTitle('drawing', '<svg/>')).toBe('Drawing')
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (words) => {
      const title = typedBlockTitle('page', `<title>${words}</title>`)
      expect(title.trim()).toBe(title)
      expect([...title].length).toBeGreaterThan(0)
      expect([...title].length).toBeLessThanOrEqual(80)
      expect(title).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}]/u)
    }),
  )
})

test('U22-j: a page without a title is called by its first heading that has words, else "Page"', () => {
  const called = (code: string) => typedBlockTitle('page', code)
  expect(
    called('<title></title><H2 class="x">Coffee &amp; <em>cake</em>\n</H2><h1>Later</h1>'),
  ).toBe('Coffee & cake')
  expect(called('<!-- <h1>Old</h1> --><script>"<h1>No</h1>"</script><h1> </h1><h3>Yes</h3>')).toBe('Yes') // prettier-ignore
  // A letter that gets longer when made small moves nothing.
  expect(called(`${'\u0130'.repeat(20)}<H1>Harbour</H1>`)).toBe('Harbour')
  expect(called('<h1>never closed')).toBe('Page')
  expect(called('<header>Top</header><p>Words</p>')).toBe('Page')
  // A drawing has no headings.
  expect(typedBlockTitle('drawing', '<svg><h1>x</h1></svg>')).toBe('Drawing')
  const bits = fc.constantFrom('<h1>', '</h1>', '<H2 a="b">', '</h2>', '<!--', '-->', '<script>', '</script>', '<title>', '\u0130', 'word', ' ', '&lt;', '<') // prettier-ignore
  fc.assert(
    fc.property(fc.array(bits, { maxLength: 40 }), (some) => {
      const name = called(some.join(''))
      expect(name.trim()).toBe(name)
      expect([...name].length).toBeGreaterThan(0)
      expect([...name].length).toBeLessThanOrEqual(80)
      expect(name).not.toMatch(/<h\d|<\/h\d/i)
    }),
    { numRuns: 2000 },
  )
  // Made to be slow: it still takes no time a person would notice.
  const begin = performance.now()
  for (const bit of ['<h1>', '<!--', '<h1><', '<title', '<h1></h1>']) called(bit.repeat(20_000))
  expect(performance.now() - begin).toBeLessThan(1000)
})

test('U24-e: no text, however deep its lists go, takes more than time that grows with its length', () => {
  const page = '```html\n<p>\n```\n\n'
  const size = 100_000
  const slow = [
    `${'- '.repeat(size)}x`,
    `${'- '.repeat(size)}x\n${'\n'.repeat(size)}`,
    `${'- '.repeat(size)}x\n${' '.repeat(size)}x`,
    `${'>'.repeat(size)}\n`.repeat(3),
    `${'1. '.repeat(size)}\n${'* '.repeat(size)}`,
    `-${' '.repeat(size)}x\n${'_ '.repeat(size)}x`,
  ]
  for (const text of slow) {
    const begin = performance.now()
    expect(fencedBlocks(page + text)).toEqual([{ language: 'html', code: '<p>' }])
    // Before the limit the first alone took seconds.
    expect(performance.now() - begin).toBeLessThan(1000)
  }
})

test('blocks as deep as Score follows are found; deeper ones are words', () => {
  const at = (depth: number) => `${'> '.repeat(depth)}\`\`\`html\n${'> '.repeat(depth)}<p>`
  expect(fencedBlocks(at(NESTED_MAX))).toEqual([{ language: 'html', code: '<p>' }])
  expect(fencedBlocks(at(NESTED_MAX + 1))).toEqual([])
})
